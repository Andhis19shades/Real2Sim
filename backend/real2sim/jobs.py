from __future__ import annotations

import json
import os
import sqlite3
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from .config import PipelineConfig, resolve_run_root
from .mujoco_stage import simulate_validation
from .pipeline import run_pipeline


REPO_ROOT = Path(__file__).resolve().parents[2]
OUTPUTS_ROOT = Path(os.environ.get("REAL2SIM_OUTPUTS_DIR", REPO_ROOT / "data" / "outputs")).expanduser().resolve()
OUTPUTS_ROOT.mkdir(parents=True, exist_ok=True)
DB_PATH = OUTPUTS_ROOT / ".jobs.sqlite3"
# One reconstruction at a time: two at once peaked at 13 GB on a 16 GB Mac.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="real2sim")
_lock = threading.Lock()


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


def submit_job(job_id: str, config_data: dict[str, Any] | None = None) -> None:
    _set_status(job_id, "queued", "queued", config=config_data or {})
    _executor.submit(run_job, job_id, config_data)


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
