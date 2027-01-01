from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import shutil
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
import numpy as np
from pydantic import BaseModel

from .blender_process import locate_blender
from .config import PipelineConfig, resolve_run_root
from .jobs import OUTPUTS_ROOT, create_job, get_job, run_job, set_source, simulate_job, start_worker, stop_worker, submit_job, submit_splats
from .common import make_logger, software_versions
from .mujoco_stage import simulate_validation
from .real_scale import build_real_scale, install_real_scale, read_real_scale, remove_real_scale, simulation_scene, steps_to_land
from .reconstruction import _openmvs_executables
from .splats import brush_tool, splat_state


@asynccontextmanager
async def _lifespan(_: FastAPI):
    await asyncio.to_thread(start_worker)
    yield
    stop_worker()


app = FastAPI(title="Real2Sim local backend", version="1.0.0", lifespan=_lifespan, description="Image/video to MuJoCo reconstruction pipeline")
REPO_ROOT = Path(__file__).resolve().parents[2]
DRONE_ROOT = REPO_ROOT / "data" / "experiments" / "drone_inference"
DEFAULT_CONFIG_PATH = REPO_ROOT / "backend" / "configs" / "default.json"
MAX_DRONE_UPLOAD_BYTES = 100 * 1024 * 1024
_SIMULATION_LOCK = threading.Lock()
_SIMULATION_SESSIONS: dict[str, dict[str, Any]] = {}


def _run_root(run_id: str) -> Path:
    if not run_id or Path(run_id).name != run_id or run_id in {".", ".."}:
        raise HTTPException(400, "Invalid run identifier")
    root = (OUTPUTS_ROOT / run_id).resolve()
    if OUTPUTS_ROOT.resolve() not in root.parents:
        raise HTTPException(400, "Invalid run identifier")
    return root


def _manifest(root: Path) -> dict[str, Any]:
    path = root / "manifest.json"
    if not path.is_file():
        raise HTTPException(404, "Run manifest not found")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise HTTPException(500, "Run manifest could not be read") from error


def _run_summary(root: Path, manifest: dict[str, Any]) -> dict[str, Any]:
    metrics = manifest.get("metrics", {})
    stages = manifest.get("stages", [])
    successful_simulation = any(
        stage.get("name") == "mujoco_physics_validation" and stage.get("status") == "succeeded"
        for stage in stages
    )
    return {
        "run_id": root.name,
        "status": manifest.get("status", "unknown"),
        "dataset": Path(str(manifest.get("input", {}).get("source", "unknown"))).name,
        "dataset_id": manifest.get("input", {}).get("dataset_id"),
        "started_at_epoch_s": manifest.get("started_at_epoch_s"),
        "finished_at_epoch_s": manifest.get("finished_at_epoch_s"),
        "duration_s": manifest.get("duration_s"),
        "registered_images": metrics.get("registered_images"),
        "mesh_vertices": metrics.get("mesh_vertices"),
        "mesh_faces": metrics.get("mesh_faces"),
        "simulation_steps": metrics.get("simulation_steps"),
        "mujoco_load_seconds": metrics.get("mujoco_load_seconds"),
        "probe_contact_steps": metrics.get("probe_contact_steps"),
        "max_probe_contact_force_n": metrics.get("max_probe_contact_force_n"),
        "simulation_passed": successful_simulation,
        "dense_point_count": metrics.get("dense_point_count"),
        "sparse_point_count": metrics.get("sparse_point_count"),
        "registration_rate": metrics.get("registration_rate"),
        "reprojection_error_px": metrics.get("reprojection_error_px"),
        "current_stage": manifest.get("current_stage"),
        "stage_count": len(stages),
        "stages": [{"name": stage.get("name"), "status": stage.get("status"),
                    "duration_s": stage.get("duration_s"), "error": stage.get("error")}
                   for stage in stages],
        "warnings": len(manifest.get("warnings", [])),
        "errors": len(manifest.get("errors", [])),
        "available_artifacts": sorted(manifest.get("artifacts", {}).keys()),
    }


def _discover_runs() -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if not OUTPUTS_ROOT.is_dir():
        return records
    for child in OUTPUTS_ROOT.iterdir():
        if not child.is_dir() or child.name.startswith("."):
            continue
        manifest_path = child / "manifest.json"
        if not manifest_path.is_file():
            continue
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            record = _run_summary(child, manifest)
            record["_sort_time"] = manifest.get("finished_at_epoch_s") or manifest.get("started_at_epoch_s") or manifest_path.stat().st_mtime
            records.append(record)
        except (OSError, json.JSONDecodeError):
            continue
    return sorted(records, key=lambda item: float(item["_sort_time"]), reverse=True)


def _drone_model_path() -> Path:
    configured = os.environ.get("REAL2SIM_DRONE_MODEL")
    return Path(configured).expanduser().resolve() if configured else (
        DRONE_ROOT / "models" / "visdrone-yolo9-preview-6e91496.onnx"
    )


def _get_live_simulation(run_id: str, root: Path) -> dict[str, Any]:
    session = _SIMULATION_SESSIONS.get(run_id)
    if session is not None:
        return session
    model_path, metres_per_unit, calibrated = simulation_scene(root, _manifest(root))
    if not model_path.is_file():
        raise HTTPException(409, "This run has no MuJoCo validation scene")
    try:
        import mujoco

        model = mujoco.MjModel.from_xml_path(str(model_path))
        data = mujoco.MjData(model)
        mujoco.mj_forward(model, data)
    except (ImportError, ValueError, RuntimeError) as error:
        raise HTTPException(409, f"MuJoCo could not load this run: {error}") from error
    if len(_SIMULATION_SESSIONS) >= 4:
        oldest = min(_SIMULATION_SESSIONS, key=lambda key: _SIMULATION_SESSIONS[key]["created_at"])
        _SIMULATION_SESSIONS.pop(oldest, None)
    session = {
        "model": model,
        "data": data,
        "created_at": time.monotonic(),
        "steps_completed": 0,
        "probe_contact_steps": 0,
        "max_probe_contact_force_n": 0.0,
        "status": "ready",
        "metres_per_unit": metres_per_unit,
        "calibrated": calibrated,
    }
    _SIMULATION_SESSIONS[run_id] = session
    return session


def _live_simulation_snapshot(run_id: str, session: dict[str, Any]) -> dict[str, Any]:
    data = session["data"]
    finite = bool(data.qpos.size and np.isfinite(data.qpos).all() and np.isfinite(data.qvel).all())
    return {
        "run_id": run_id,
        "status": "running" if session["status"] == "running" else session["status"],
        "steps_completed": session["steps_completed"],
        "simulation_time_s": float(data.time),
        "timestep_s": float(session["model"].opt.timestep),
        "state_finite": finite,
        "contact_count": int(data.ncon),
        "probe_contact_steps": session["probe_contact_steps"],
        "max_probe_contact_force_n": session["max_probe_contact_force_n"],
        # Lengths and forces are metres and newtons only when calibrated is true.
        "calibrated": session["calibrated"],
        "metres_per_unit": session["metres_per_unit"],
        "probe_start_height": float(session["model"].qpos0[2]) if session["model"].nq >= 3 else None,
        "qpos": data.qpos.tolist(),
        "qvel": data.qvel.tolist(),
        "probe_position": data.qpos[:3].tolist() if data.qpos.size >= 3 else None,
        "probe_orientation_wxyz": data.qpos[3:7].tolist() if data.qpos.size >= 7 else None,
    }


def _drone_run_detail(root: Path, manifest: dict[str, Any]) -> dict[str, Any]:
    prediction_path = root / "predictions.json"
    input_dir = root / "input"
    input_files = sorted(path for path in input_dir.iterdir() if path.is_file()) if input_dir.is_dir() else []
    input_artifact = f"input/{input_files[0].name}" if input_files else "input/missing"
    try:
        predictions = json.loads(prediction_path.read_text(encoding="utf-8")) if prediction_path.is_file() else None
    except (OSError, json.JSONDecodeError):
        predictions = None
    return {
        "available": True,
        "run_id": root.name,
        "manifest": manifest,
        "predictions": predictions,
        "artifacts": {
            "original_image": f"/api/experiments/drone-inference/{root.name}/artifacts/{input_artifact}",
            "annotated_image": f"/api/experiments/drone-inference/{root.name}/artifacts/annotated.jpg",
            "predictions": f"/api/experiments/drone-inference/{root.name}/artifacts/predictions.json",
            "report": f"/api/experiments/drone-inference/{root.name}/artifacts/inference_report.md",
            "model_info": f"/api/experiments/drone-inference/{root.name}/artifacts/model_info.json",
        },
    }


@app.get("/api/health")
def health() -> dict[str, Any]:
    versions = software_versions()
    openmvs_bin = os.environ.get("REAL2SIM_OPENMVS_BIN_DIR")
    if not openmvs_bin:
        try:
            default_config = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
            openmvs_bin = default_config.get("openmvs_bin_dir")
        except (OSError, json.JSONDecodeError):
            openmvs_bin = None
    if not openmvs_bin:
        runs = _discover_runs()
        if runs:
            try:
                latest_manifest = _manifest(_run_root(runs[0]["run_id"]))
                openmvs_bin = latest_manifest.get("configuration", {}).get("openmvs_bin_dir")
            except HTTPException:
                openmvs_bin = None
    interface_colmap, densify_point_cloud = _openmvs_executables(PipelineConfig(openmvs_bin_dir=openmvs_bin))
    pycolmap_available = importlib.util.find_spec("pycolmap") is not None
    opencv_available = importlib.util.find_spec("cv2") is not None
    mujoco_available = importlib.util.find_spec("mujoco") is not None
    drone_model = _drone_model_path()
    return {"status": "ok", "python": versions["python"], "dependencies": {
        "backend_api": {"available": True, "status": "ok"},
        "blender": {"available": bool(locate_blender()), "path": locate_blender()},
        "mujoco": {"available": mujoco_available, "version": versions.get("mujoco")},
        "colmap": {"available": pycolmap_available, "implementation": "PyCOLMAP",
                   "version": versions.get("pycolmap"), "cli_available": bool(shutil.which("colmap")),
                   "cli_path": shutil.which("colmap"), "cuda": False},
        "pycolmap": {"available": pycolmap_available, "version": versions.get("pycolmap"), "cuda": False},
        "open3d": {"available": importlib.util.find_spec("open3d") is not None, "version": versions.get("open3d")},
        "opencv": {"available": opencv_available, "version": versions.get("cv2")},
        "openmvs": {"available": bool(interface_colmap and densify_point_cloud),
                    "interface_colmap": str(interface_colmap) if interface_colmap else None,
                    "densify_point_cloud": str(densify_point_cloud) if densify_point_cloud else None},
        "brush": {"available": brush_tool() is not None, "path": str(brush_tool()) if brush_tool() else None},
        "drone_inference": {"available": opencv_available and drone_model.is_file(),
                            "runtime": "OpenCV DNN / ONNX / CPU" if opencv_available else None,
                            "model_available": drone_model.is_file(),
                            "model_path": str(drone_model) if drone_model.is_file() else None,
                            "model_version": "visdrone-yolo9-preview@6e91496"},
        "ffmpeg": {"available": shutil.which("ffmpeg") is not None, "path": shutil.which("ffmpeg")},
        "ffprobe": {"available": shutil.which("ffprobe") is not None, "path": shutil.which("ffprobe")},
    }, "optional_limitations": ["Dense COLMAP Patch-Match Stereo is unavailable in the installed CPU-only PyCOLMAP wheel."]}


@app.get("/api/dashboard")
def dashboard_data() -> dict[str, Any]:
    runs = _discover_runs()
    successful = [run for run in runs if run["status"] == "succeeded"]
    return {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "statistics": {
            "projects": None,
            "projects_note": "The backend currently tracks processing runs, not separate project records.",
            "tracked_runs": len(runs),
            "successful_reconstructions": len(successful),
            "processed_images": sum(int(run["registered_images"] or 0) for run in successful),
            "generated_meshes": sum(1 for run in successful if run["mesh_vertices"] is not None),
            "simulation_runs": sum(1 for run in successful if run["simulation_passed"]),
        },
        "latest_run": runs[0] if runs else None,
        "recent_runs": runs[:12],
        "run_history_source": str(OUTPUTS_ROOT),
    }


@app.get("/api/config/default")
def default_config() -> dict[str, Any]:
    try:
        return json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise HTTPException(500, "Default pipeline configuration could not be read") from error


@app.get("/api/runs/{run_id}")
def run_details(run_id: str) -> dict[str, Any]:
    root = _run_root(run_id)
    manifest = _manifest(root)
    return {"run": _run_summary(root, manifest), "manifest": manifest, "real_scale": read_real_scale(root),
            "splats": splat_state(root)}


class RealScaleRequest(BaseModel):
    points: list[list[float]]
    distance_m: float


def _measurable_run(run_id: str) -> Path:
    root = _run_root(run_id)
    job = get_job(run_id)
    if _manifest(root).get("status") != "succeeded" or (job and job["status"] in {"queued", "running"}):
        raise HTTPException(409, "Wait for this run to finish first")
    return root


@app.put("/api/runs/{run_id}/real-scale")
def set_real_scale(run_id: str, request: RealScaleRequest) -> dict[str, Any]:
    root = _measurable_run(run_id)
    logger = make_logger(root / "logs" / "dashboard-simulation.jsonl", name="real2sim-dashboard")
    try:
        staging = build_real_scale(root, request.points, request.distance_m, logger)
    except FileNotFoundError as error:
        raise HTTPException(409, str(error)) from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    with _SIMULATION_LOCK:
        result = install_real_scale(root, staging)
        _SIMULATION_SESSIONS.pop(run_id, None)  # The open simulation still has the old size.
    return result


@app.delete("/api/runs/{run_id}/real-scale")
def delete_real_scale(run_id: str) -> dict[str, Any]:
    root = _measurable_run(run_id)
    with _SIMULATION_LOCK:
        remove_real_scale(root)
        _SIMULATION_SESSIONS.pop(run_id, None)
    return {"run_id": run_id, "real_scale": None}


@app.get("/api/runs/{run_id}/splats")
def run_splats(run_id: str) -> dict[str, Any]:
    root = _run_root(run_id)
    _manifest(root)
    return splat_state(root)


@app.post("/api/runs/{run_id}/splats", status_code=202)
def start_splats(run_id: str) -> dict[str, Any]:
    root = _measurable_run(run_id)
    if brush_tool() is None:
        raise HTTPException(503, "Brush, the tool that makes the realistic view, is not installed")
    if not submit_splats(root):
        raise HTTPException(409, "The realistic view of this run is already being made")
    return splat_state(root)


@app.get("/api/runs/{run_id}/logs")
def run_log_records(run_id: str) -> dict[str, Any]:
    root = _run_root(run_id)
    _manifest(root)
    path = root / "logs" / "run.jsonl"
    lines = path.read_text(encoding="utf-8").splitlines() if path.is_file() else []
    records: list[dict[str, Any]] = []
    for line in lines:
        try:
            records.append(json.loads(line))
        except json.JSONDecodeError:
            records.append({"raw": line})
    return {"run_id": run_id, "logs": records}


@app.get("/api/runs/{run_id}/artifacts/{artifact_path:path}")
def run_artifact(run_id: str, artifact_path: str):
    root = _run_root(run_id)
    _manifest(root)
    try:
        path = (root / artifact_path).resolve()
    except (OSError, ValueError) as error:
        raise HTTPException(400, "Invalid artifact path") from error
    if root.resolve() not in path.parents or not path.is_file():
        raise HTTPException(404, "Artifact not found")
    return FileResponse(path, filename=path.name)


@app.post("/api/runs/{run_id}/simulate")
def simulate_existing_run(run_id: str, steps: int = 500) -> dict[str, Any]:
    if not 1 <= steps <= 100_000:
        raise HTTPException(422, "steps must be between 1 and 100000")
    root = _run_root(run_id)
    model_path, _, calibrated = simulation_scene(root, _manifest(root))
    if not model_path.is_file():
        raise HTTPException(409, "This run has no MuJoCo validation scene")
    report_path = root / "reports" / f"simulation-dashboard-{uuid.uuid4().hex[:10]}.json"
    logger = make_logger(root / "logs" / "dashboard-simulation.jsonl", name="real2sim-dashboard")
    try:
        if calibrated: steps = steps_to_land(model_path, steps)
        result = {**simulate_validation(model_path, report_path, steps, logger), "calibrated": calibrated}
    except (FileNotFoundError, RuntimeError, ValueError) as error:
        raise HTTPException(409, str(error)) from error
    return {**result, "report_url": f"/api/runs/{run_id}/artifacts/{report_path.relative_to(root)}"}


@app.post("/api/runs/{run_id}/simulation/live/start")
def start_live_simulation(run_id: str) -> dict[str, Any]:
    root = _run_root(run_id)
    _manifest(root)
    with _SIMULATION_LOCK:
        session = _get_live_simulation(run_id, root)
        session["status"] = "running"
        return _live_simulation_snapshot(run_id, session)


@app.post("/api/runs/{run_id}/simulation/live/pause")
def pause_live_simulation(run_id: str) -> dict[str, Any]:
    _run_root(run_id)
    with _SIMULATION_LOCK:
        session = _SIMULATION_SESSIONS.get(run_id)
        if session is None:
            raise HTTPException(409, "Start the live simulation before pausing it")
        session["status"] = "paused"
        return _live_simulation_snapshot(run_id, session)


@app.post("/api/runs/{run_id}/simulation/live/reset")
def reset_live_simulation(run_id: str) -> dict[str, Any]:
    root = _run_root(run_id)
    _manifest(root)
    try:
        import mujoco
    except ImportError as error:
        raise HTTPException(503, "MuJoCo is unavailable in the backend environment") from error
    with _SIMULATION_LOCK:
        session = _get_live_simulation(run_id, root)
        mujoco.mj_resetData(session["model"], session["data"])
        mujoco.mj_forward(session["model"], session["data"])
        session.update({"steps_completed": 0, "probe_contact_steps": 0,
                        "max_probe_contact_force_n": 0.0, "status": "paused"})
        return _live_simulation_snapshot(run_id, session)


@app.post("/api/runs/{run_id}/simulation/live/step")
def step_live_simulation(run_id: str, steps: int = 25) -> dict[str, Any]:
    if not 1 <= steps <= 1000:
        raise HTTPException(422, "steps must be between 1 and 1000")
    try:
        import mujoco
    except ImportError as error:
        raise HTTPException(503, "MuJoCo is unavailable in the backend environment") from error
    _run_root(run_id)
    with _SIMULATION_LOCK:
        session = _SIMULATION_SESSIONS.get(run_id)
        if session is None or session["status"] != "running":
            raise HTTPException(409, "Start the live simulation before stepping it")
        model, data = session["model"], session["data"]
        force = np.zeros(6, dtype=np.float64)
        for _ in range(steps):
            mujoco.mj_step(model, data)
            session["steps_completed"] += 1
            hit_probe = False
            for index in range(data.ncon):
                contact = data.contact[index]
                names = {
                    mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_GEOM, int(contact.geom1)),
                    mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_GEOM, int(contact.geom2)),
                }
                if "probe_sphere" in names:
                    hit_probe = True
                    mujoco.mj_contactForce(model, data, index, force)
                    session["max_probe_contact_force_n"] = max(
                        session["max_probe_contact_force_n"], float(np.linalg.norm(force[:3]))
                    )
            if hit_probe:
                session["probe_contact_steps"] += 1
            if not (np.isfinite(data.qpos).all() and np.isfinite(data.qvel).all()):
                session["status"] = "failed"
                break
        return _live_simulation_snapshot(run_id, session)


@app.get("/api/experiments/drone-inference/latest")
def latest_drone_inference() -> dict[str, Any]:
    if not DRONE_ROOT.is_dir():
        return {"available": False, "reason": "No persisted drone inference runs are available."}
    runs: list[tuple[float, Path, dict[str, Any]]] = []
    for root in DRONE_ROOT.glob("run-*"):
        manifest_path = root / "manifest.json"
        if not root.is_dir() or not manifest_path.is_file():
            continue
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            timestamp = manifest_path.stat().st_mtime
            runs.append((timestamp, root, manifest))
        except (OSError, json.JSONDecodeError):
            continue
    if not runs:
        return {"available": False, "reason": "No persisted drone inference runs are available."}
    _, root, manifest = max(runs, key=lambda record: record[0])
    return _drone_run_detail(root, manifest)


@app.get("/api/experiments/drone-inference/{run_id}/artifacts/{artifact_path:path}")
def drone_inference_artifact(run_id: str, artifact_path: str):
    if Path(run_id).name != run_id or run_id in {".", ".."}:
        raise HTTPException(400, "Invalid run identifier")
    root = (DRONE_ROOT / run_id).resolve()
    if DRONE_ROOT.resolve() not in root.parents or not (root / "manifest.json").is_file():
        raise HTTPException(404, "Drone inference run not found")
    path = (root / artifact_path).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Artifact not found")
    return FileResponse(path, filename=path.name)


@app.post("/api/experiments/drone-inference", status_code=201)
async def upload_and_infer_drone_image(file: UploadFile = File(...)) -> dict[str, Any]:
    suffix = Path(file.filename or "drone-image.jpg").suffix.lower()
    if suffix not in {".jpg", ".jpeg", ".png", ".tif", ".tiff"}:
        raise HTTPException(415, "Upload one JPEG, PNG, or TIFF image")
    model_path = _drone_model_path()
    if not model_path.is_file():
        raise HTTPException(503, "The configured VisDrone ONNX checkpoint is unavailable")
    DRONE_ROOT.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_id = f"run-ui-{timestamp}-{uuid.uuid4().hex[:8]}"
    run_root = DRONE_ROOT / run_id
    input_dir = run_root / "input"
    input_dir.mkdir(parents=True, exist_ok=False)
    filename = Path(file.filename or f"drone-image{suffix}").name
    destination = input_dir / filename
    total_bytes = 0
    try:
        with destination.open("wb") as target:
            while chunk := await file.read(1024 * 1024):
                total_bytes += len(chunk)
                if total_bytes > MAX_DRONE_UPLOAD_BYTES:
                    raise HTTPException(413, "Drone image exceeds the 100 MiB upload limit")
                target.write(chunk)
        if total_bytes == 0:
            raise HTTPException(400, "Uploaded image is empty")
        from backend.vision_experiment.drone_inference import run_inference

        await asyncio.to_thread(run_inference, destination, model_path, run_root)
        manifest = json.loads((run_root / "manifest.json").read_text(encoding="utf-8"))
        return _drone_run_detail(run_root, manifest)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(422, f"Drone inference failed: {error}") from error
    finally:
        await file.close()


@app.post("/api/jobs", status_code=201)
async def create_job_endpoint(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    if not files: raise HTTPException(400, "At least one file is required")
    job_id, root = create_job()
    upload_dir = root / "input" / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    for upload in files:
        name = Path(upload.filename or "upload.bin").name
        if Path(name).suffix.lower() not in {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".mp4", ".mov", ".zip"}:
            shutil.rmtree(root, ignore_errors=True)
            suffix = Path(name).suffix.lower()
            hint = " Export HEIC photos as JPG first." if suffix in {".heic", ".heif"} else ""
            raise HTTPException(415, f"{name} is not a supported file. Upload JPG, PNG or TIFF photos, or a ZIP of them.{hint}")
        destination = upload_dir / name
        with destination.open("wb") as target:
            while chunk := await upload.read(1024 * 1024): target.write(chunk)
        await upload.close()
    source: Path = upload_dir
    if len(files) == 1:
        source = upload_dir / Path(files[0].filename or "upload.bin").name
    set_source(job_id, source)
    return {"job_id": job_id, "status": "uploaded", "input_files": len(files)}


@app.post("/api/jobs/{job_id}/run", status_code=202)
def start_job(job_id: str, config: dict[str, Any] | None = None) -> dict[str, Any]:
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    if job["status"] in {"queued", "running"}: raise HTTPException(409, "Job is already running")
    if config is None and job["config_json"]:
        config = json.loads(job["config_json"])  # A restart keeps the settings the run was started with.
    try:
        PipelineConfig.from_dict(config)
    except (TypeError, ValueError) as error:
        raise HTTPException(422, str(error)) from error
    if not submit_job(job_id, config): raise HTTPException(409, "Job is already running")
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    manifest = job.get("manifest", {})
    return {"job_id": job_id, "status": job["status"], "current_stage": job["current_stage"],
            "completed_stages": [s["name"] for s in manifest.get("stages", []) if s.get("status") == "succeeded"],
            "errors": manifest.get("errors", []), "warnings": manifest.get("warnings", []),
            "metrics": manifest.get("metrics", {}), "available_artifacts": list(manifest.get("artifacts", {}).values()),
            "error": job.get("error")}


@app.get("/api/jobs/{job_id}/logs")
def job_logs(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    path = resolve_run_root(OUTPUTS_ROOT, job_id) / "logs" / "run.jsonl"
    lines = path.read_text(encoding="utf-8").splitlines() if path.is_file() else []
    records = []
    for line in lines:
        try: records.append(json.loads(line))
        except json.JSONDecodeError: records.append({"raw": line})
    return {"job_id": job_id, "logs": records}


@app.get("/api/jobs/{job_id}/artifacts")
def list_artifacts(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    return {"job_id": job_id, "artifacts": [str(path.relative_to(root)) for path in root.rglob("*") if path.is_file() and ".jobs.sqlite3" not in str(path)]}


@app.get("/api/jobs/{job_id}/artifacts/{artifact_path:path}")
def retrieve_artifact(job_id: str, artifact_path: str):
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    try: path = (root / artifact_path).resolve()
    except (OSError, ValueError) as error: raise HTTPException(400, "Invalid artifact path") from error
    if root not in path.parents or not path.is_file(): raise HTTPException(404, "Artifact not found")
    return FileResponse(path, filename=path.name)


@app.post("/api/jobs/{job_id}/simulate")
def simulate(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if not job: raise HTTPException(404, "Job not found")
    try: return simulate_job(job_id)
    except (FileNotFoundError, RuntimeError) as error: raise HTTPException(409, str(error)) from error
