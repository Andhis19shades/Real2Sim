from __future__ import annotations

import math
import shutil
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import numpy as np

from .common import write_json


def build_mjcf(run_root: Path, visual_path: Path, collision_paths: list[Path],
               mesh_bounds: tuple[np.ndarray, np.ndarray], timestep: float) -> tuple[Path, Path]:
    import mujoco
    asset_dir = run_root / "mujoco" / "assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    visual_copy = asset_dir / "visual_mesh.obj"
    shutil.copy2(visual_path, visual_copy)
    collision_copies = []
    for index, source in enumerate(collision_paths):
        destination = asset_dir / f"collision_{index:03d}.obj"
        shutil.copy2(source, destination)
        collision_copies.append(destination)
    minimum, maximum = mesh_bounds
    probe_z = max(0.75, float(maximum[2] - minimum[2]) + 0.5)
    root = ET.Element("mujoco", model="real2sim_reconstruction")
    ET.SubElement(root, "compiler", angle="radian", meshdir="assets", autolimits="true")
    ET.SubElement(root, "option", timestep=f"{timestep:.8g}", gravity="0 0 -9.81", integrator="implicitfast")
    ET.SubElement(root, "size", njmax="2000", nconmax="500")
    asset = ET.SubElement(root, "asset")
    ET.SubElement(asset, "mesh", name="environment_visual_mesh", file=visual_copy.name)
    for index, path in enumerate(collision_copies):
        ET.SubElement(asset, "mesh", name=f"environment_collision_{index:03d}", file=path.name)
    world = ET.SubElement(root, "worldbody")
    ET.SubElement(world, "light", name="key", pos="0 -4 8", dir="0 0 -1", diffuse="0.8 0.8 0.8")
    ET.SubElement(world, "camera", name="overview", pos="3 -5 3", xyaxes="1 0 0 0 0.5 1")
    ET.SubElement(world, "geom", name="ground_plane", type="plane", pos="0 0 -0.02", size="100 100 0.1",
                  rgba="0.25 0.28 0.32 1", friction="0.8 0.1 0.1", contype="1", conaffinity="1")
    static = ET.SubElement(world, "body", name="reconstructed_environment", pos="0 0 0")
    ET.SubElement(static, "geom", name="environment_visual", type="mesh", mesh="environment_visual_mesh",
                  contype="0", conaffinity="0", rgba="0.62 0.68 0.74 1")
    for index in range(len(collision_copies)):
        ET.SubElement(static, "geom", name=f"environment_collision_{index:03d}", type="mesh",
                      mesh=f"environment_collision_{index:03d}", contype="1", conaffinity="1",
                      friction="0.8 0.1 0.1", rgba="0.2 0.7 0.25 0.18")
    probe = ET.SubElement(world, "body", name="validation_probe", pos=f"0 0 {probe_z:.8g}")
    ET.SubElement(probe, "freejoint", name="probe_free")
    ET.SubElement(probe, "geom", name="probe_sphere", type="sphere", size="0.08", mass="0.25",
                  rgba="0.9 0.2 0.15 1", contype="1", conaffinity="1", friction="0.8 0.1 0.1")
    model_path = run_root / "mujoco" / "environment.xml"
    model_path.parent.mkdir(parents=True, exist_ok=True)
    ET.indent(root, space="  ")
    ET.ElementTree(root).write(model_path, encoding="utf-8", xml_declaration=True)
    ET.parse(model_path)
    validation_path = run_root / "mujoco" / "validation_scene.xml"
    shutil.copy2(model_path, validation_path)
    # Confirm all references resolve through the actual MuJoCo compiler.
    model = mujoco.MjModel.from_xml_path(str(model_path))
    if model.nmesh != 1 + len(collision_copies):
        raise RuntimeError(f"MuJoCo loaded {model.nmesh} meshes, expected {1 + len(collision_copies)}")
    return model_path, validation_path


def simulate_validation(model_path: Path, report_path: Path, steps: int, logger) -> dict[str, Any]:
    import mujoco
    started = time.perf_counter()
    model = mujoco.MjModel.from_xml_path(str(model_path))
    load_seconds = time.perf_counter() - started
    data = mujoco.MjData(model)
    finite = True
    probe_contact_steps = 0
    total_contact_steps = 0
    max_contact_force = 0.0
    force = np.zeros(6)
    for _ in range(steps):
        mujoco.mj_step(model, data)
        if data.ncon:
            total_contact_steps += 1
        for index in range(data.ncon):
            contact = data.contact[index]
            names = {mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_GEOM, int(contact.geom1)),
                     mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_GEOM, int(contact.geom2))}
            if "probe_sphere" in names:
                probe_contact_steps += 1
                mujoco.mj_contactForce(model, data, index, force)
                max_contact_force = max(max_contact_force, float(np.linalg.norm(force[:3])))
        if not (np.isfinite(data.qpos).all() and np.isfinite(data.qvel).all() and np.isfinite(data.sensordata).all()):
            finite = False
            break
    result = {"status": "passed" if finite and data.time > 0 else "failed", "mujoco_version": mujoco.__version__,
              "model_load_seconds": load_seconds, "steps_requested": steps, "steps_completed": int(data.time / model.opt.timestep),
              "simulation_time_s": float(data.time), "state_finite": finite,
              "contact_steps": total_contact_steps, "probe_contact_steps": probe_contact_steps,
              "max_probe_contact_force_n": max_contact_force,
              "qpos": data.qpos.tolist(), "qvel": data.qvel.tolist(), "model": str(model_path)}
    write_json(report_path, result)
    logger.info("MuJoCo validation %s: %d steps, probe contact in %d steps", result["status"], result["steps_completed"], probe_contact_steps)
    return result
