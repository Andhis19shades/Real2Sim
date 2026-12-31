from __future__ import annotations

import hashlib
import importlib.metadata
import json
import logging
import os
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import psutil


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return json.dumps({
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(record.created)),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }, ensure_ascii=False)


def make_logger(log_path: Path, name: str = "real2sim") -> logging.Logger:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_key = hashlib.sha256(str(log_path.resolve()).encode()).hexdigest()[:12]
    logger = logging.getLogger(f"{name}.{log_key}")
    logger.setLevel(logging.INFO)
    logger.propagate = False
    if not logger.handlers:
        file_handler = logging.FileHandler(log_path, encoding="utf-8")
        file_handler.setFormatter(JsonFormatter())
        console_handler = logging.StreamHandler()
        console_handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
        logger.addHandler(file_handler)
        logger.addHandler(console_handler)
    return logger


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stable_json_hash(value: Any) -> str:
    data = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    return hashlib.sha256(data).hexdigest()


def software_versions() -> dict[str, str | None]:
    versions: dict[str, str | None] = {"python": platform.python_version(), "platform": platform.platform()}
    distributions = {"numpy": "numpy", "PIL": "Pillow", "cv2": "opencv-python-headless",
                     "pycolmap": "pycolmap", "open3d": "open3d", "mujoco": "mujoco",
                     "fastapi": "fastapi", "uvicorn": "uvicorn", "multipart": "python-multipart",
                     "psutil": "psutil", "pydantic": "pydantic", "coacd": "coacd", "torch": "torch"}
    for package, distribution in distributions.items():
        try:
            versions[package] = importlib.metadata.version(distribution)
        except importlib.metadata.PackageNotFoundError:
            versions[package] = None
    for binary in ("ffmpeg", "ffprobe", "colmap", "blender"):
        executable = shutil.which(binary)
        versions[f"{binary}_path"] = executable
        if not executable:
            versions[binary] = None
            continue
        flag = "-version" if binary in {"ffmpeg", "ffprobe"} else "--version"
        try:
            result = subprocess.run([executable, flag], capture_output=True, text=True, timeout=15, check=False)
            lines = (result.stdout or result.stderr).splitlines()
            versions[binary] = lines[0].strip() if lines else "installed; version string unavailable"
        except (OSError, subprocess.TimeoutExpired):
            versions[binary] = "installed; version command failed"
    return versions


def memory_mb() -> float:
    return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)


def process_tree_memory_mb() -> float:
    """RSS for the orchestrator and its live children, in MiB."""
    root = psutil.Process(os.getpid())
    processes = [root]
    try:
        processes.extend(root.children(recursive=True))
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        pass
    rss = 0
    for process in processes:
        try:
            rss += process.memory_info().rss
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return rss / (1024 * 1024)


def run_command(command: list[str], *, timeout: float, logger: logging.Logger) -> subprocess.CompletedProcess[str]:
    logger.info("$ %s", " ".join(command))
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False)
    if result.stdout.strip():
        logger.info("stdout: %s", result.stdout.strip()[-8000:])
    if result.stderr.strip():
        logger.info("stderr: %s", result.stderr.strip()[-8000:])
    if result.returncode:
        raise RuntimeError(f"Command failed with exit code {result.returncode}: {' '.join(command)}\n{result.stderr[-2000:]}")
    return result


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, sort_keys=True, default=str) + "\n", encoding="utf-8")
    temporary.replace(path)


def safe_child(root: Path, relative_path: str) -> Path:
    root = root.resolve()
    candidate = (root / relative_path).resolve()
    if candidate != root and root not in candidate.parents:
        raise ValueError("Artifact path escapes the job directory")
    return candidate
