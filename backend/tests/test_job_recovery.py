from __future__ import annotations

import json
import subprocess
import sys
import threading
import time

import psutil
import pytest
from fastapi.testclient import TestClient

from backend.real2sim import api, jobs


@pytest.fixture
def outputs(tmp_path, monkeypatch):
    for module in (jobs, api): monkeypatch.setattr(module, "OUTPUTS_ROOT", tmp_path)
    monkeypatch.setattr(jobs, "DB_PATH", tmp_path / ".jobs.sqlite3")
    monkeypatch.setattr(jobs, "LOCK_PATH", tmp_path / ".backend.lock")
    monkeypatch.setattr(jobs, "_lock_file", None)
    monkeypatch.setattr(jobs, "_own_jobs", set())
    jobs._init_db()
    yield tmp_path
    if jobs._lock_file: jobs._lock_file.close()


def _unfinished_job(status="running", manifest=None, config=None):
    job_id, root = jobs.create_job()
    (root / "input" / "uploads").mkdir(parents=True)
    (root / "input" / "uploads" / "photo.jpg").write_bytes(b"original")
    jobs._set_status(job_id, status, status, config=config)
    if manifest: (root / "manifest.json").write_text(json.dumps(manifest))
    return job_id, root


def _running_manifest():
    return {"status": "running", "current_stage": "point_cloud_processing", "input": {"source": "photos"},
            "stages": [{"name": "input_validation_and_preprocessing", "status": "succeeded"},
                       {"name": "point_cloud_processing", "status": "running"}]}


def test_run_cut_off_by_a_stop_is_interrupted_and_restarts_with_its_settings(outputs, monkeypatch):
    job_id, root = _unfinished_job(manifest=_running_manifest(), config={"voxel_size": 0.05})
    release, seen = threading.Event(), {}

    def fake_pipeline(source, run_root, config, status_callback):
        seen.update(source=source, config=config)
        release.wait(5)

    monkeypatch.setattr(jobs, "run_pipeline", fake_pipeline)
    with TestClient(api.app) as client:
        assert client.get(f"/api/jobs/{job_id}").json()["status"] == "interrupted"
        shown = client.get(f"/api/runs/{job_id}").json()
        assert shown["run"]["status"] == "interrupted"
        assert shown["manifest"]["interrupted_stage"] == "point_cloud_processing"
        assert [stage["status"] for stage in shown["run"]["stages"]] == ["succeeded", "interrupted"]

        assert client.post(f"/api/jobs/{job_id}/run").status_code == 202
        assert client.get(f"/api/runs/{job_id}").json()["run"]["status"] == "queued"
        assert client.post(f"/api/jobs/{job_id}/run").status_code == 409
        release.set()
        jobs._executor.submit(lambda: None).result(5)
        assert client.get(f"/api/jobs/{job_id}").json()["status"] == "succeeded"
    assert seen["config"].voxel_size == 0.05
    assert (root / "input" / "uploads" / "photo.jpg").read_bytes() == b"original"


def test_queued_run_without_files_yet_stays_visible(outputs):
    job_id, _ = _unfinished_job(status="queued")
    with TestClient(api.app) as client:
        latest = client.get("/api/dashboard").json()["latest_run"]
    assert (latest["run_id"], latest["status"]) == (job_id, "interrupted")


def test_finished_run_keeps_its_result_when_only_the_last_update_was_lost(outputs):
    job_id, _ = _unfinished_job(manifest={"status": "succeeded", "current_stage": "completed", "stages": []})
    with TestClient(api.app) as client:
        assert client.get(f"/api/jobs/{job_id}").json()["status"] == "succeeded"


def test_second_backend_leaves_a_live_run_alone(outputs):
    job_id, _ = _unfinished_job(manifest=_running_manifest())
    holder = subprocess.Popen([sys.executable, "-c",
                               "import fcntl,sys,time; f=open(sys.argv[1],'a'); fcntl.flock(f,fcntl.LOCK_EX); print('held',flush=True); time.sleep(60)",
                               str(jobs.LOCK_PATH)], stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout.readline().strip() == "held"
        with TestClient(api.app) as client:
            assert client.get(f"/api/jobs/{job_id}").json()["status"] == "running"
            holder.kill(); holder.wait()
            deadline = time.time() + 5
            while client.get(f"/api/jobs/{job_id}").json()["status"] == "running" and time.time() < deadline: time.sleep(0.1)
            assert client.get(f"/api/jobs/{job_id}").json()["status"] == "interrupted"
    finally:
        holder.kill(); holder.wait(); holder.stdout.close()


def test_tools_left_by_a_crash_are_stopped(outputs):
    _, root = _unfinished_job(manifest=_running_manifest())
    # The parent exits at once, as a crashed backend would, and leaves the tool running.
    pid = int(subprocess.run([sys.executable, "-c",
                              "import subprocess,sys; print(subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)',sys.argv[1]],stdout=subprocess.DEVNULL).pid)",
                              str(root / "scene.mvs")], capture_output=True, text=True, check=True).stdout)
    with TestClient(api.app): pass
    assert not psutil.pid_exists(pid) or psutil.Process(pid).status() == psutil.STATUS_ZOMBIE
