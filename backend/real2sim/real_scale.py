"""Give a finished run its real size from one measured distance between two points marked on its model.

Everything is written to the run's `real_scale/` folder. The reconstruction's own files are never changed, so
removing that folder brings the run back to how it was.
"""
from __future__ import annotations

import json
import math
import shutil
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import numpy as np

from .common import write_json
from .mujoco_stage import simulate_validation

FOLDER = "real_scale"
MIN_DISTANCE_M, MAX_DISTANCE_M = 0.001, 10_000.0
# Marks closer than this share of the model's longest side turn a small click error into a large size error.
MIN_MARK_SEPARATION = 0.02
BALL_CLEARANCE_M = 0.3


def read_real_scale(root: Path) -> dict[str, Any] | None:
    try:
        return json.loads((root / FOLDER / "scale.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def simulation_scene(root: Path, manifest: dict[str, Any]) -> tuple[Path, float, bool]:
    """The scene to simulate, the size of one model unit in it, and whether its lengths are metres."""
    measured = read_real_scale(root)
    scene = root / FOLDER / "validation_scene.xml"
    if measured and scene.is_file():
        return scene, float(measured["metres_per_unit"]), True
    return root / "mujoco" / "validation_scene.xml", 1.0, bool((manifest.get("scale") or {}).get("calibrated"))


def steps_to_land(scene: Path, steps: int) -> int:
    """At least `steps`, and more when the test ball needs longer to fall in a tall scene."""
    root = ET.parse(scene).getroot()
    timestep = float(root.find("option").get("timestep"))
    height = float(root.find("worldbody/body[@name='validation_probe']").get("pos").split()[2])
    return max(steps, min(10_000, math.ceil((math.sqrt(2 * max(height, 0.0) / 9.81) + 0.3) / timestep)))


def _write_scene(source: Path, destination: Path, scale: float, model_height: float) -> None:
    tree = ET.parse(source)
    root = tree.getroot()
    # MuJoCo scales the meshes while loading, so the large mesh files are shared instead of copied.
    root.find("compiler").set("meshdir", "../mujoco/assets")
    for mesh in root.iterfind("asset/mesh"):
        mesh.set("scale", " ".join([f"{scale:.10g}"] * 3))
    ground = root.find("worldbody/geom[@name='ground_plane']")
    ground.set("pos", " ".join(f"{float(value) * scale:.8g}" for value in ground.get("pos").split()))
    probe = root.find("worldbody/body[@name='validation_probe']")
    probe.set("pos", f"0 0 {model_height * scale + BALL_CLEARANCE_M:.8g}")
    tree.write(destination, encoding="utf-8", xml_declaration=True)


def _write_scaled_obj(source: Path, destination: Path, scale: float) -> None:
    with source.open(encoding="utf-8") as lines, destination.open("w", encoding="utf-8") as target:
        for line in lines:
            if line.startswith("v "):
                _, x, y, z, *colour = line.split()
                line = " ".join(["v", *(f"{float(value) * scale:.8g}" for value in (x, y, z)), *colour]) + "\n"
            target.write(line)


def build_real_scale(root: Path, points: list[list[float]], distance_m: float, logger) -> Path:
    """Build the measured files in a temporary folder, for `install_real_scale` to put in place."""
    if not math.isfinite(distance_m) or not MIN_DISTANCE_M <= distance_m <= MAX_DISTANCE_M:
        raise ValueError("The real distance must be between 1 mm and 10 km")
    marks = np.asarray(points, dtype=float)
    if marks.shape != (2, 3) or not np.isfinite(marks).all():
        raise ValueError("Mark exactly two points on the model")
    source_scene, source_mesh = root / "mujoco" / "validation_scene.xml", root / "mesh" / "clean_mesh.obj"
    try:
        report = json.loads((root / "mesh" / "mesh_report.json").read_text(encoding="utf-8"))
        low, high = np.asarray(report["normalized_bounds_min"]), np.asarray(report["normalized_bounds_max"])
    except (OSError, json.JSONDecodeError, KeyError) as error:
        raise FileNotFoundError("This run has no finished model to measure") from error
    if not source_scene.is_file() or not source_mesh.is_file():
        raise FileNotFoundError("This run has no finished model to measure")
    longest = float((high - low).max())
    if (marks < low - 0.05 * longest).any() or (marks > high + 0.05 * longest).any():
        raise ValueError("Both points must be on the model")
    measured = float(np.linalg.norm(marks[1] - marks[0]))
    if measured < MIN_MARK_SEPARATION * longest:
        raise ValueError("The two points are too close together. Mark something longer for a reliable size")
    scale = distance_m / measured

    staging = root / f".{FOLDER}-{uuid.uuid4().hex[:10]}"
    staging.mkdir()
    try:
        scene = staging / "validation_scene.xml"
        _write_scene(source_scene, scene, scale, float(high[2] - low[2]))
        _write_scaled_obj(source_mesh, staging / "model_in_metres.obj", scale)
        simulation = simulate_validation(scene, staging / "simulation_report.json", steps_to_land(scene, 500), logger)
        simulation.update({"model": str(root / FOLDER / scene.name), "calibrated": True})
        write_json(staging / "simulation_report.json", simulation)
        write_json(staging / "scale.json", {
            "unit": "m", "method": "user_known_distance_and_two_marked_model_points",
            "points_model": marks.tolist(), "known_distance_m": distance_m, "measured_distance_model": measured,
            "metres_per_unit": scale, "size_m": ((high - low) * scale).tolist(), "simulation": simulation})
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return staging


def install_real_scale(root: Path, staging: Path) -> dict[str, Any]:
    remove_real_scale(root)
    staging.rename(root / FOLDER)
    return read_real_scale(root) or {}


def remove_real_scale(root: Path) -> None:
    if (root / FOLDER).is_dir(): shutil.rmtree(root / FOLDER)
