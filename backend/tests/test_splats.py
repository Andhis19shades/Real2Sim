from __future__ import annotations

import json
import stat
import time

import pytest
from fastapi.testclient import TestClient

from backend.real2sim import api, jobs, splats

# Stands in for Brush: checks what it is given, reports progress and writes a file in the splat format.
FAKE_BRUSH = """#!/usr/bin/env python3
import struct, sys
from pathlib import Path
source, options = Path(sys.argv[1]), dict(zip(sys.argv[2::2], sys.argv[3::2]))
assert (source / "sparse/0/images.bin").is_file() and any((source / "images").iterdir())
print("Refine iter 201, 2 splats.", flush=True)
if {fail}: sys.exit("out of memory")
names = ["x", "y", "z", "scale_0", "scale_1", "scale_2", "opacity", "rot_0", "rot_1", "rot_2", "rot_3", "f_dc_0", "f_dc_1", "f_dc_2"]
header = "ply\\nformat binary_little_endian 1.0\\nelement vertex 2\\n" + "".join(f"property float {{n}}\\n" for n in names) + "end_header\\n"
Path(options["--export-path"], options["--export-name"]).write_bytes(header.encode() + struct.pack("<28f", *range(28))[:{size}])
"""


@pytest.fixture
def run(tmp_path, monkeypatch):
    outputs = tmp_path / "outputs"
    for module in (jobs, api): monkeypatch.setattr(module, "OUTPUTS_ROOT", outputs)
    monkeypatch.setattr(jobs, "DB_PATH", outputs / ".jobs.sqlite3")
    monkeypatch.setattr(jobs, "LOCK_PATH", outputs / ".backend.lock")
    monkeypatch.setattr(splats, "_active", {})
    monkeypatch.setattr(splats, "MIN_AVAILABLE_MEMORY_GB", 0)
    root = outputs / "scan"
    photos = root / "reconstruction" / "openmvs" / "undistorted"
    (photos / "images").mkdir(parents=True)
    (photos / "images" / "a.jpg").write_bytes(b"photo")
    (photos / "sparse").mkdir()
    import pycolmap
    pycolmap.Reconstruction().write_binary(str(photos / "sparse"))
    (root / "manifest.json").write_text(json.dumps({"status": "succeeded"}))
    jobs._init_db()
    return root


def _brush(tmp_path, monkeypatch, fail=False, size=112):
    tool = tmp_path / "brush_app"
    tool.write_text(FAKE_BRUSH.format(fail=fail, size=size))
    tool.chmod(tool.stat().st_mode | stat.S_IXUSR)
    monkeypatch.setenv("REAL2SIM_BRUSH", str(tool))


def _finish(client):
    for _ in range(200):
        state = client.get("/api/runs/scan/splats").json()
        if state["status"] not in {"queued", "running"}: return state
        time.sleep(0.05)
    raise AssertionError("The realistic view did not finish")


def _files(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*")
            if path.is_file() and not {"logs", "splats"} & set(path.relative_to(root).parts)}


def test_makes_a_splat_file_and_leaves_the_run_unchanged(run, tmp_path, monkeypatch):
    _brush(tmp_path, monkeypatch)
    before = _files(run)
    client = TestClient(api.app)
    assert client.get("/api/runs/scan").json()["splats"]["status"] == "none"
    assert client.post("/api/runs/scan/splats").status_code == 202
    state = _finish(client)
    assert state["status"] == "ready", state
    assert state["result"]["splat_count"] == 2
    assert client.get(f"/api/runs/scan/artifacts/{state['result']['file']}").status_code == 200
    assert _files(run) == before


@pytest.mark.parametrize("fault", [{"fail": True}, {"size": 60}])
def test_a_failed_try_keeps_the_earlier_result(run, tmp_path, monkeypatch, fault):
    _brush(tmp_path, monkeypatch)
    client = TestClient(api.app)
    client.post("/api/runs/scan/splats")
    first = _finish(client)["result"]
    _brush(tmp_path, monkeypatch, **fault)
    client.post("/api/runs/scan/splats")
    state = _finish(client)
    assert state["status"] == "failed" and state["error"]
    assert state["result"] == first
    assert not (run / splats.WORK_FOLDER).exists()


def test_only_finished_runs_and_one_request_at_a_time(run, tmp_path, monkeypatch):
    _brush(tmp_path, monkeypatch)
    client = TestClient(api.app)
    monkeypatch.setattr(jobs._executor, "submit", lambda *_: None)
    assert client.post("/api/runs/scan/splats").status_code == 202
    assert client.post("/api/runs/scan/splats").status_code == 409
    (run / "manifest.json").write_text(json.dumps({"status": "running"}))
    splats._active.clear()
    assert client.post("/api/runs/scan/splats").status_code == 409


def test_says_when_brush_is_missing(run, tmp_path, monkeypatch):
    monkeypatch.delenv("REAL2SIM_BRUSH", raising=False)
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.setattr(splats, "PROJECT_BRUSH", tmp_path / "missing")
    client = TestClient(api.app)
    assert client.get("/api/runs/scan/splats").json()["available"] is False
    assert client.post("/api/runs/scan/splats").status_code == 503
