from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import tarfile
from pathlib import Path


ARCHIVE_URL = "https://cvg.cit.tum.de/rgbd/dataset/freiburg1/rgbd_dataset_freiburg1_xyz.tgz"


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare a small real-image sample from TUM RGB-D fr1/xyz")
    parser.add_argument("--download-dir", type=Path, default=Path("data/sample/downloads"))
    parser.add_argument("--output-dir", type=Path, default=Path("data/sample/tum-fr1-xyz"))
    parser.add_argument("--count", type=int, default=120)
    args = parser.parse_args()
    if args.count < 3: raise SystemExit("--count must be at least 3")
    args.download_dir.mkdir(parents=True, exist_ok=True)
    archive = args.download_dir / "rgbd_dataset_freiburg1_xyz.tgz"
    if not archive.exists():
        partial = archive.with_name(archive.name + ".part")
        try:
            subprocess.run(["curl", "-fLsS", "--retry", "3", ARCHIVE_URL, "-o", str(partial)], check=True)
            partial.replace(archive)
        except Exception:
            partial.unlink(missing_ok=True)
            raise
    destination = args.output_dir.resolve()
    image_dir = destination / "images"
    if image_dir.exists(): shutil.rmtree(image_dir)
    image_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r:gz") as tar:
        members = [m for m in tar.getmembers() if m.isfile() and "/rgb/" in f"/{m.name}" and m.name.lower().endswith(".png")]
        if not members: raise SystemExit("No RGB frames found in the TUM archive")
        members.sort(key=lambda member: member.name)
        indices = sorted({round(i * (len(members)-1) / (args.count-1)) for i in range(args.count)})
        selected = [members[index] for index in indices]
        for index, member in enumerate(selected):
            source = tar.extractfile(member)
            if source is None: raise RuntimeError(f"Cannot read archive member {member.name}")
            target = image_dir / f"frame_{index:04d}.png"
            with source, target.open("wb") as output: output.write(source.read())
        info = {"dataset": "TUM RGB-D fr1/xyz", "dataset_url": ARCHIVE_URL,
                "license": "CC BY 4.0", "sequence": "rgbd_dataset_freiburg1_xyz",
                "archive_rgb_frame_count": len(members), "selected_count": len(selected),
                "selected_archive_members": [m.name for m in selected],
                "attribution": "J. Sturm, N. Engelhard, F. Endres, W. Burgard and D. Cremers, TUM RGB-D Benchmark (2012)."}
    camera = {"camera_model": "PINHOLE", "image_width": 640, "image_height": 480,
              "params": [517.3, 516.5, 318.6, 255.3],
              "source": "TUM RGB-D fr1 RGB intrinsics; image stream is output by the OpenNI driver"}
    (destination / "camera_calibration.json").write_text(json.dumps(camera, indent=2) + "\n", encoding="utf-8")
    (destination / "dataset_info.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(info, indent=2))


if __name__ == "__main__": main()
