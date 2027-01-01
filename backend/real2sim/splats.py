"""Make a realistic view (Gaussian splats) of a finished run with Brush, which trains on Apple graphics chips.

The camera positions and photos come from the run itself. Everything is written to the run's `splats/` folder and
the reconstruction's own files are never changed. Splats are only for looking at: they have no surface, so the
simulation keeps using the mesh.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np
import psutil

from .common import make_logger, sha256_file, write_json

FOLDER = "splats"
WORK_FOLDER = ".splats-work"
# Brush copy kept with the project, used when no other location is configured.
PROJECT_BRUSH = Path(__file__).resolve().parents[2] / "data" / "tooling" / "brush" / "brush_app"
# More photos need more training steps. Beyond this range the picture improves too little for the extra heat and time.
STEPS_PER_PHOTO, MIN_STEPS, MAX_STEPS = 120, 3000, 7000
# Keeps the file near 50 MB, which a browser can load, and the training within a 16 GB Mac.
MAX_SPLATS = 400_000
COLOUR_DETAIL = 1  # Spherical harmonics degree: shine that changes a little with the viewing angle.
MAX_IMAGE_SIZE = 1280
MAX_SEED_POINTS = 80_000
MIN_AVAILABLE_MEMORY_GB = 2.5
TIMEOUT_S = 3600
_PROGRESS = re.compile(r"(?:Refine|Eval) iter (\d+)")

_lock = threading.Lock()
_active: dict[str, dict[str, Any]] = {}


def brush_tool() -> Path | None:
    configured = os.environ.get("REAL2SIM_BRUSH")
    for candidate in (Path(configured).expanduser() if configured else None, PROJECT_BRUSH):
        if candidate is not None and candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate.resolve()
    found = shutil.which("brush_app") or shutil.which("brush")
    return Path(found).resolve() if found else None


def read_splats(root: Path) -> dict[str, Any] | None:
    try:
        saved = json.loads((root / FOLDER / "splats.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return saved if (root / FOLDER / "scene.ply").is_file() else None


def splat_state(root: Path) -> dict[str, Any]:
    """What the website shows: none, queued, running, failed or ready."""
    with _lock:
        active = dict(_active.get(root.name) or {})
    saved = read_splats(root)
    state = active or ({"status": "ready"} if saved else {"status": "none"})
    return {**state, "available": brush_tool() is not None, "result": saved}


def claim(root: Path) -> bool:
    """Reserve this run. Returns False when its splats are already queued or being made."""
    with _lock:
        if _active.get(root.name, {}).get("status") in {"queued", "running"}:
            return False
        _active[root.name] = {"status": "queued", "progress": 0.0}
        return True


def _update(root: Path, **values: Any) -> None:
    with _lock:
        _active[root.name] = {**_active.get(root.name, {}), **values}


def _model_folder(root: Path) -> Path:
    """The COLMAP model the run used. A run can hold several partial ones, and the report names the chosen one."""
    sparse = root / "reconstruction" / "sparse"
    report = json.loads((root / "reconstruction" / "reconstruction_report.json").read_text(encoding="utf-8"))
    chosen = sparse / str(report.get("model_id", 0))
    if not (chosen / "images.bin").is_file():
        raise FileNotFoundError("This run has no saved camera positions")
    return chosen


def prepare_photos(root: Path, work: Path) -> int:
    """Collect straightened photos and their cameras in `work`, without touching the run's own copies."""
    import pycolmap
    straightened = root / "reconstruction" / "openmvs" / "undistorted"
    if (straightened / "images").is_dir() and (straightened / "sparse" / "images.bin").is_file():
        shutil.copytree(straightened / "images", work / "images", copy_function=_link_or_copy)
        shutil.copytree(straightened / "sparse", work / "sparse" / "0")
    else:
        photos = root / "preprocessing" / "images"
        if not photos.is_dir():
            raise FileNotFoundError("The photos of this run are no longer available")
        options = pycolmap.UndistortCameraOptions()
        options.max_image_size = MAX_IMAGE_SIZE
        pycolmap.undistort_images(str(work), str(_model_folder(root)), str(photos), undistort_options=options)
        # Brush looks for the model in sparse/0.
        loose = [path for path in (work / "sparse").iterdir() if path.is_file()]
        (work / "sparse" / "0").mkdir(exist_ok=True)
        for path in loose: path.rename(work / "sparse" / "0" / path.name)
        for name in ("stereo", "run-colmap-geometric.sh", "run-colmap-photometric.sh"):
            path = work / name
            shutil.rmtree(path) if path.is_dir() else path.unlink(missing_ok=True)
    return pycolmap.Reconstruction(str(work / "sparse" / "0")).num_reg_images()


def seed_from_dense_points(root: Path, work: Path) -> int:
    """Start from the run's dense points when it has them: far more places to begin than the few sparse points."""
    dense = root / "pointcloud" / "dense_cloud.ply"
    if not dense.is_file():
        return 0
    import open3d as o3d
    cloud = o3d.io.read_point_cloud(str(dense))
    points, colours = np.asarray(cloud.points), np.asarray(cloud.colors)
    usable = np.flatnonzero(np.isfinite(points).all(axis=1))
    if len(usable) < 1000 or len(colours) != len(points):
        return 0
    chosen = np.random.default_rng(0).choice(usable, min(MAX_SEED_POINTS, len(usable)), replace=False)
    sparse = o3d.io.read_point_cloud(str(root / "pointcloud" / "sparse_cloud.ply"))  # Also covers the far background.
    if len(sparse.points) and len(sparse.colors) == len(sparse.points):
        points = np.vstack((points[chosen], np.asarray(sparse.points)))
        colours = np.vstack((colours[chosen], np.asarray(sparse.colors)))
    else:
        points, colours = points[chosen], colours[chosen]
    with (work / "sparse" / "0" / "points3D.txt").open("w", encoding="ascii") as target:  # Read before points3D.bin.
        for index, (point, colour) in enumerate(zip(points, np.rint(colours * 255).astype(int)), 1):
            target.write(f"{index} {point[0]:.7g} {point[1]:.7g} {point[2]:.7g} {colour[0]} {colour[1]} {colour[2]} 0\n")
    return len(points)


def _link_or_copy(source: str, destination: str) -> str:
    try:
        os.link(source, destination)
    except OSError:
        shutil.copy2(source, destination)
    return destination


def _train(command: list[str], log_path: Path, on_step: Callable[[int], None]) -> None:
    # Low priority, so the Mac stays usable while this runs.
    low_priority = ["nice", "-n", "10"] if shutil.which("nice") else []
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen([*low_priority, *command], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                   encoding="utf-8", errors="replace", env={**os.environ, "RUST_LOG": "info", "NO_COLOR": "1"})
        timer = threading.Timer(TIMEOUT_S, process.kill)
        timer.start()
        try:
            for line in process.stdout:
                log.write(line)
                log.flush()
                if found := _PROGRESS.search(line): on_step(int(found.group(1)))
            code = process.wait()
        finally:
            timer.cancel()
            if process.poll() is None: process.kill()
    if code:
        tail = log_path.read_text(encoding="utf-8").strip().splitlines()[-1:]
        raise RuntimeError(f"Brush stopped with code {code}{': ' + tail[0][:300] if tail else ''}")


def count_splats(path: Path) -> int:
    """Number of splats in the file, after checking that it is a splat file and not cut off."""
    with path.open("rb") as stream:
        header = stream.read(64 * 1024).split(b"end_header\n", 1)[0]
    text = header.decode("ascii", errors="replace")
    count = re.search(r"element vertex (\d+)", text)
    properties = re.findall(r"^property float (\S+)$", text, re.MULTILINE)
    if not count or not {"x", "scale_0", "rot_0", "f_dc_0", "opacity"} <= set(properties):
        raise RuntimeError("Brush did not write a readable splat file")
    splats = int(count.group(1))
    if splats < 1 or path.stat().st_size < len(header) + 11 + splats * len(properties) * 4:
        raise RuntimeError("The splat file is empty or incomplete")
    return splats


def make_splats(root: Path) -> dict[str, Any]:
    """Train splats for one finished run. The previous result stays until the new one is complete."""
    started = time.perf_counter()
    work = root / WORK_FOLDER
    logger = make_logger(root / "logs" / "splats.jsonl", name="real2sim-splats")
    _update(root, status="running", progress=0.0, error=None)
    try:
        brush = brush_tool()
        if brush is None:
            raise RuntimeError("Brush, the tool that makes the realistic view, is not installed")
        available = psutil.virtual_memory().available / 1024 ** 3
        if available < MIN_AVAILABLE_MEMORY_GB:
            raise RuntimeError(f"Only {available:.1f} GB of memory is free and {MIN_AVAILABLE_MEMORY_GB:.1f} GB is needed. "
                               "Close some apps and try again")
        if work.exists(): shutil.rmtree(work)
        data, result = work / "data", work / "result"
        data.mkdir(parents=True)
        result.mkdir()
        photos = prepare_photos(root, data)
        seeds = seed_from_dense_points(root, data)
        steps = min(MAX_STEPS, max(MIN_STEPS, photos * STEPS_PER_PHOTO))
        command = [str(brush), str(data), "--total-steps", str(steps), "--max-splats", str(MAX_SPLATS),
                   "--sh-degree", str(COLOUR_DETAIL), "--max-resolution", str(MAX_IMAGE_SIZE),
                   "--growth-stop-iter", str(int(steps * 0.8)), "--export-every", str(steps),
                   "--export-path", str(result), "--export-name", "scene.ply"]
        logger.info("$ %s", " ".join(command))
        _train(command, root / "logs" / "splats-brush.log",
               lambda done: _update(root, progress=min(0.99, done / steps)))
        splats = count_splats(result / "scene.ply")
        saved = {"engine": "Brush", "splat_count": splats, "photos": photos, "dense_seed_points": seeds, "steps": steps,
                 "file": f"{FOLDER}/scene.ply", "size_bytes": (result / "scene.ply").stat().st_size,
                 "sha256": sha256_file(result / "scene.ply"), "duration_s": time.perf_counter() - started,
                 "finished_at_epoch_s": time.time()}
        write_json(result / "splats.json", saved)
        target = root / FOLDER
        if target.exists(): shutil.rmtree(target)
        result.rename(target)
        logger.info("Made %d splats from %d photos in %.0f s", splats, photos, saved["duration_s"])
        with _lock: _active.pop(root.name, None)
        return saved
    except Exception as error:
        logger.exception("Splats failed")
        _update(root, status="failed", error=(str(error) or type(error).__name__).splitlines()[0][:300])
        raise
    finally:
        shutil.rmtree(work, ignore_errors=True)
