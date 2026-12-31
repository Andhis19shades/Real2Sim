from __future__ import annotations

import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.real2sim import api, jobs
from backend.real2sim.mujoco_stage import build_mjcf

BOX = np.array([[x, y, z] for x in (-0.5, 0.5) for y in (-0.3, 0.3) for z in (0.0, 0.2)])


@pytest.fixture
def run(tmp_path, monkeypatch):
    import open3d as o3d
    for module in (jobs, api): monkeypatch.setattr(module, "OUTPUTS_ROOT", tmp_path)
    monkeypatch.setattr(jobs, "DB_PATH", tmp_path / ".jobs.sqlite3")
    monkeypatch.setattr(jobs, "LOCK_PATH", tmp_path / ".backend.lock")
    monkeypatch.setattr(api, "_SIMULATION_SESSIONS", {})
    jobs._init_db()
    root = tmp_path / "box"
    (root / "mesh").mkdir(parents=True)
    hull, _ = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(BOX)).compute_convex_hull()
    mesh_path = root / "mesh" / "clean_mesh.obj"
    o3d.io.write_triangle_mesh(str(mesh_path), hull, write_vertex_normals=False)
    build_mjcf(root, mesh_path, [mesh_path], (BOX.min(axis=0), BOX.max(axis=0)), 0.002)
    (root / "mesh" / "mesh_report.json").write_text(json.dumps(
        {"normalized_bounds_min": BOX.min(axis=0).tolist(), "normalized_bounds_max": BOX.max(axis=0).tolist()}))
    (root / "manifest.json").write_text(json.dumps({"status": "succeeded", "scale": {"calibrated": False}}))
    return root


def _files(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*")
            if path.is_file() and "logs" not in path.parts}


WIDTH = [[-0.5, -0.3, 0.2], [0.5, -0.3, 0.2]]


@pytest.mark.parametrize("width_m", [0.02, 0.33, 12.0])
def test_measured_width_gives_real_size_forces_and_leaves_the_run_unchanged(run, width_m):
    import mujoco
    before = _files(run)
    client = TestClient(api.app)
    saved = client.put("/api/runs/box/real-scale", json={"points": WIDTH, "distance_m": width_m})
    assert saved.status_code == 200, saved.text
    assert saved.json()["size_m"] == pytest.approx([width_m, 0.6 * width_m, 0.2 * width_m])
    assert client.get("/api/runs/box").json()["real_scale"]["metres_per_unit"] == pytest.approx(width_m)

    model = mujoco.MjModel.from_xml_path(str(run / "real_scale" / "validation_scene.xml"))
    corners = [[float(value) for value in line.split()[1:4]] for line in
               (run / "real_scale" / "model_in_metres.obj").read_text().splitlines() if line.startswith("v ")]
    assert np.ptp(corners, axis=0) == pytest.approx([width_m, 0.6 * width_m, 0.2 * width_m], rel=1e-5)
    vertices = model.mesh_vert[:model.mesh_vertnum[0]]
    assert sorted(np.ptp(vertices, axis=0)) == pytest.approx(sorted([width_m, 0.6 * width_m, 0.2 * width_m]), rel=1e-3)

    # A 250 g ball at rest presses with its weight, which is what makes the readout newtons.
    data = mujoco.MjData(model)
    for _ in range(6000): mujoco.mj_step(model, data)
    force, total = np.zeros(6), 0.0
    for index in range(data.ncon):
        mujoco.mj_contactForce(model, data, index, force)
        total += force[0]
    if width_m > 1: assert total == pytest.approx(0.25 * 9.81, rel=0.05)

    checked = client.post("/api/runs/box/simulate").json()
    assert checked["calibrated"] and checked["probe_contact_steps"] > 0
    live = client.post("/api/runs/box/simulation/live/reset").json()
    assert live["calibrated"] and live["metres_per_unit"] == pytest.approx(width_m)
    assert live["probe_position"][2] == pytest.approx(0.2 * width_m + 0.3)

    assert client.delete("/api/runs/box/real-scale").status_code == 200
    assert client.get("/api/runs/box").json()["real_scale"] is None
    live = client.post("/api/runs/box/simulation/live/reset").json()
    assert not live["calibrated"] and live["metres_per_unit"] == 1.0
    after = {name: data for name, data in _files(run).items() if "simulation-dashboard-" not in name}
    assert after == before


@pytest.mark.parametrize("points,distance", [
    (WIDTH, 0), (WIDTH, -1), (WIDTH[:1], 1), ([[0, 0, 0.2], [0.001, 0, 0.2]], 1), ([[0, 0, 0.2], [9, 0, 0]], 1)])
def test_unusable_measurement_is_refused_and_keeps_the_previous_one(run, points, distance):
    client = TestClient(api.app)
    assert client.put("/api/runs/box/real-scale", json={"points": WIDTH, "distance_m": 0.33}).status_code == 200
    assert client.put("/api/runs/box/real-scale", json={"points": points, "distance_m": distance}).status_code == 422
    assert client.get("/api/runs/box").json()["real_scale"]["known_distance_m"] == 0.33
    assert not list(run.glob(".real_scale-*"))


def test_without_a_measurement_forces_stay_in_model_units(run):
    client = TestClient(api.app)
    assert client.get("/api/runs/box").json()["real_scale"] is None
    assert client.post("/api/runs/box/simulate").json()["calibrated"] is False


def test_unfinished_run_cannot_be_measured(run):
    (run / "manifest.json").write_text(json.dumps({"status": "running"}))
    response = TestClient(api.app).put("/api/runs/box/real-scale", json={"points": WIDTH, "distance_m": 1})
    assert response.status_code == 409
