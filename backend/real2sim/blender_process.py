from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

from .common import run_command, write_json


def locate_blender() -> str | None:
    executable = shutil.which("blender")
    if executable:
        return executable
    candidates = [Path("/Applications/Blender.app/Contents/MacOS/Blender"),
                  Path.home() / "Applications/Blender.app/Contents/MacOS/Blender"]
    for candidate in candidates:
        if candidate.is_file(): return str(candidate)
    return None


def process_with_blender(mesh_path: Path, output_dir: Path, logger, required: bool = True) -> dict[str, Any]:
    blender = locate_blender()
    if not blender:
        if required:
            raise RuntimeError("Blender is required by this run but was not found on PATH or in standard application locations")
        return {"available": False, "warning": "Blender was unavailable; Blender processing was skipped."}
    output_dir.mkdir(parents=True, exist_ok=True)
    script = Path(__file__).resolve().parents[1] / "scripts" / "blender_process_scene.py"
    command = [blender, "--background", "--factory-startup", "--python", str(script), "--",
               "--input", str(mesh_path.resolve()), "--output-dir", str(output_dir.resolve())]
    run_command(command, timeout=900, logger=logger)
    required_paths = [output_dir / "processed_environment.blend", output_dir / "visual_mesh.obj"]
    missing = [str(path) for path in required_paths if not path.is_file()]
    if missing:
        raise RuntimeError(f"Blender did not create required outputs: {missing}")
    version_result = subprocess.run([blender, "--version"], capture_output=True, text=True, timeout=15, check=False)
    version_lines = (version_result.stdout or version_result.stderr).splitlines()
    if version_result.returncode != 0 or not version_lines:
        raise RuntimeError("Blender completed the scene export but its version could not be recorded")
    report = {"available": True, "executable": blender, "version": version_lines[0].strip(), "headless": True,
              "processed_environment": str(required_paths[0]), "visual_mesh": str(required_paths[1])}
    write_json(output_dir / "blender_report.json", report)
    return report
