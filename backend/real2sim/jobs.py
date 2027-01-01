from __future__ import annotations

import calendar
import json
import logging
import os
import shutil
import sqlite3
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import psutil

from .common import write_json
from .config import PipelineConfig, resolve_run_root
from .mujoco_stage import simulate_validation
from .pipeline import run_pipeline
from .splats import WORK_FOLDER, claim, make_splats

try:
    import fcntl
except ImportError:  # Windows has no flock, so there only one backend may use the outputs folder.
    fcntl = None


REPO_ROOT = Path(__file__).resolve().parents[2]
OUTPUTS_ROOT = Path(os.environ.get("REAL2SIM_OUTPUTS_DIR", REPO_ROOT / "data" / "outputs")).expanduser().resolve()
OUTPUTS_ROOT.mkdir(parents=True, exist_ok=True)
DB_PATH = OUTPUTS_ROOT / ".jobs.sqlite3"
# One reconstruction at a time: two at once peaked at 13 GB on a 16 GB Mac.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="real2sim")
_lock = threading.Lock()
# Held for as long as this backend lives. The system releases it even after a crash, so whoever gets it
# knows that no other backend is still working on the unfinished jobs.
LOCK_PATH = OUTPUTS_ROOT / ".backend.lock"
_lock_file: Any = None
_stopping = threading.Event()
_own_jobs: set[str] = set()
_logger = logging.getLogger("uvicorn.error")


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    return connection


def _init_db() -> None:
    with _connect() as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS jobs (job_id TEXT PRIMARY KEY, status TEXT NOT NULL, current_stage TEXT, source_path TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, config_json TEXT, error TEXT)")


_init_db()


def create_job() -> tuple[str, Path]:
    job_id = uuid.uuid4().hex
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    root.mkdir(parents=True)
    with _connect() as connection:
        connection.execute("INSERT INTO jobs(job_id,status,current_stage,source_path) VALUES(?,?,?,?)",
                           (job_id, "uploaded", "awaiting_run", str(root / "input" / "uploads")))
    return job_id, root


def set_source(job_id: str, source: Path) -> None:
    with _connect() as connection:
        connection.execute("UPDATE jobs SET source_path=?,updated_at=CURRENT_TIMESTAMP WHERE job_id=?",
                           (str(source.resolve()), job_id))


def get_job(job_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute("SELECT * FROM jobs WHERE job_id=?", (job_id,)).fetchone()
    if row is None: return None
    result = dict(row)
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    manifest = root / "manifest.json"
    if manifest.is_file():
        try: result["manifest"] = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError): pass
    return result


def _set_status(job_id: str, status: str, stage: str | None = None, error: str | None = None,
                config: dict[str, Any] | None = None) -> None:
    with _connect() as connection:
        connection.execute("UPDATE jobs SET status=?,current_stage=COALESCE(?,current_stage),error=?,config_json=COALESCE(?,config_json),updated_at=CURRENT_TIMESTAMP WHERE job_id=?",
                           (status, stage, error, json.dumps(config) if config is not None else None, job_id))


def run_job(job_id: str, config_data: dict[str, Any] | None = None) -> None:
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    job = get_job(job_id)
    if not job: raise KeyError(job_id)
    with _lock:
        if job["status"] == "running": raise RuntimeError(f"Job {job_id} is already running")
        _set_status(job_id, "running", "starting")
    config = PipelineConfig.from_dict(config_data)
    _set_status(job_id, "running", "starting", config=config.to_dict())
    try:
        run_pipeline(Path(job["source_path"]), root, config,
                     status_callback=lambda manifest: _set_status(job_id, manifest.get("status", "running"), manifest.get("current_stage"),
                                                                  manifest.get("errors", [{}])[-1].get("message") if manifest.get("status") == "failed" else None))
    except Exception as error:
        _set_status(job_id, "failed", error=str(error))
        return
    _set_status(job_id, "succeeded", "completed")


def submit_job(job_id: str, config_data: dict[str, Any] | None = None) -> bool:
    """Queue a job. Returns False when it is already queued or running."""
    with _connect() as connection:
        claimed = connection.execute(
            "UPDATE jobs SET status='queued',current_stage='queued',error=NULL,config_json=?,updated_at=CURRENT_TIMESTAMP "
            "WHERE job_id=? AND status NOT IN ('queued','running')", (json.dumps(config_data or {}), job_id)).rowcount
    if not claimed: return False
    _own_jobs.add(job_id)
    manifest_path = resolve_run_root(OUTPUTS_ROOT, job_id) / "manifest.json"
    manifest = _read_manifest(manifest_path)
    if manifest and manifest.get("status") == "interrupted":
        # The website reads this file, so it must not keep saying "interrupted" while the restart waits its turn.
        manifest.pop("interrupted_stage", None)
        write_json(manifest_path, {**manifest, "status": "queued", "current_stage": "queued", "stages": []})
    _executor.submit(run_job, job_id, config_data)
    return True


def submit_splats(root: Path) -> bool:
    """Queue the realistic view of a finished run behind any reconstruction. Returns False when already queued."""
    if not claim(root): return False

    def work() -> None:
        try: make_splats(root)
        except Exception: _logger.exception("The realistic view of run %s failed", root.name)

    _executor.submit(work)
    return True


def _read_manifest(path: Path) -> dict[str, Any] | None:
    try: return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError): return None


def _acquire_backend_lock() -> bool:
    global _lock_file
    if _lock_file is not None or fcntl is None: return True
    handle = LOCK_PATH.open("a")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return False
    _lock_file = handle
    return True


def _stop_leftover_tools(run_root: Path) -> None:
    """End tools such as Blender or OpenMVS that a crashed backend left working on this run."""
    leftovers = []
    for process in psutil.process_iter():
        try:
            if process.ppid() == 1 and any(str(run_root) in part for part in process.cmdline()):
                process.terminate()
                leftovers.append(process)
        except psutil.Error:
            continue
    for process in psutil.wait_procs(leftovers, timeout=5)[1]:
        try: process.kill()
        except psutil.Error: continue


def _recover_job(job: dict[str, Any]) -> None:
    job_id = job["job_id"]
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    manifest_path = root / "manifest.json"
    if root.is_dir():
        _stop_leftover_tools(root)
        manifest = _read_manifest(manifest_path)
        if manifest and manifest.get("status") in {"succeeded", "failed"}:
            # The run ended, and only the last status update was lost.
            errors = manifest.get("errors") or [{}]
            _set_status(job_id, manifest["status"], manifest.get("current_stage"),
                        errors[-1].get("message") if manifest["status"] == "failed" else None)
            return
        if manifest is None:
            manifest = {"job_id": job_id, "input": {"source": job["source_path"]},
                        "configuration": json.loads(job["config_json"] or "{}"), "stages": [], "warnings": [],
                        "errors": [], "metrics": {}, "artifacts": {},
                        "started_at_epoch_s": calendar.timegm(time.strptime(job["updated_at"], "%Y-%m-%d %H:%M:%S"))}
        manifest["status"] = "interrupted"
        stage_name = manifest.get("current_stage")
        manifest["interrupted_stage"] = stage_name if manifest["stages"] and stage_name else "queued"
        for stage in manifest["stages"]:
            if stage.get("status") == "running":
                stage.update({"status": "interrupted", "error": "The backend stopped before this stage finished."})
        write_json(manifest_path, manifest)
    _set_status(job_id, "interrupted", error="The backend stopped before this run finished.")


def _recover_jobs() -> None:
    for work in OUTPUTS_ROOT.glob(f"*/{WORK_FOLDER}"):
        _stop_leftover_tools(work)
        shutil.rmtree(work, ignore_errors=True)
    with _connect() as connection:
        rows = connection.execute("SELECT * FROM jobs WHERE status IN ('queued','running')").fetchall()
    for row in rows:
        if row["job_id"] in _own_jobs: continue
        try:
            _recover_job(dict(row))
            _logger.warning("Run %s was cut off when the backend stopped", row["job_id"])
        except Exception:
            _logger.exception("Could not recover run %s", row["job_id"])


def start_worker() -> None:
    """Mark runs that an earlier backend left unfinished as interrupted, so they can be started again."""
    _stopping.clear()
    if _acquire_backend_lock():
        _recover_jobs()
        return

    def wait_for_other_backend() -> None:
        while not _acquire_backend_lock():
            if _stopping.wait(1): return
        _recover_jobs()

    # An earlier backend is still finishing its run. Waiting on the only worker also keeps new runs from
    # starting beside it.
    _logger.warning("Another backend is still using %s; new runs wait until it is done", OUTPUTS_ROOT)
    _executor.submit(wait_for_other_backend)


def stop_worker() -> None:
    _stopping.set()


def simulate_job(job_id: str, steps: int | None = None) -> dict[str, Any]:
    root = resolve_run_root(OUTPUTS_ROOT, job_id)
    model_path = root / "mujoco" / "validation_scene.xml"
    if not model_path.is_file(): raise FileNotFoundError("The job has no generated MuJoCo validation scene")
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    count = steps or int(manifest.get("configuration", {}).get("simulation_steps", 500))
    from .common import make_logger
    result = simulate_validation(model_path, root / "reports" / "simulation_report.json", count,
                                 make_logger(root / "logs" / "run.jsonl"))
    return result
