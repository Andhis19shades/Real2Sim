from __future__ import annotations

import argparse
import json
import uuid
from pathlib import Path

from backend.real2sim.config import PipelineConfig
from backend.real2sim.jobs import OUTPUTS_ROOT, simulate_job
from backend.real2sim.pipeline import run_pipeline


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Real2Sim image/video-to-MuJoCo backend")
    commands = parser.add_subparsers(dest="command", required=True)
    process = commands.add_parser("process", help="Process images, a ZIP, or a video into a MuJoCo environment")
    process.add_argument("--input", required=True, type=Path)
    process.add_argument("--output-dir", type=Path, help="Run directory; defaults to data/outputs/<job_id>")
    process.add_argument("--config", type=Path, help="Optional JSON PipelineConfig overrides")
    process.add_argument("--known-distance-m", type=float)
    process.add_argument("--scale-reference-points", nargs=6, type=float, metavar=("X1", "Y1", "Z1", "X2", "Y2", "Z2"))
    process.add_argument("--dense", action="store_true", help="Request dense MVS using CUDA PyCOLMAP or configured OpenMVS")
    process.add_argument("--allow-missing-blender", action="store_true")
    sim = commands.add_parser("simulate", help="Retry MuJoCo validation for a completed or partially completed job")
    sim.add_argument("job_id")
    sim.add_argument("--steps", type=int)
    serve = commands.add_parser("serve", help="Start the local HTTP API")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", default=8000, type=int)
    args = parser.parse_args()

    if args.command == "process":
        values = json.loads(args.config.read_text(encoding="utf-8")) if args.config else {}
        if args.known_distance_m is not None: values["known_distance_m"] = args.known_distance_m
        if args.scale_reference_points is not None:
            values["scale_reference_points"] = [args.scale_reference_points[:3], args.scale_reference_points[3:]]
        if args.dense: values["dense_reconstruction"] = True
        if args.allow_missing_blender: values["require_blender"] = False
        config = PipelineConfig.from_dict(values)
        job_id = uuid.uuid4().hex
        run_root = args.output_dir.expanduser().resolve() if args.output_dir else OUTPUTS_ROOT / job_id
        manifest = run_pipeline(args.input, run_root, config)
        print(json.dumps({"job_id": manifest["job_id"], "status": manifest["status"],
                          "run_directory": str(run_root), "metrics": manifest["metrics"]}, indent=2))
    elif args.command == "simulate":
        print(json.dumps(simulate_job(args.job_id, args.steps), indent=2))
    elif args.command == "serve":
        import uvicorn
        uvicorn.run("backend.real2sim.api:app", host=args.host, port=args.port, reload=False)


if __name__ == "__main__":
    main()
