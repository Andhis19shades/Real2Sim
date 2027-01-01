"""Copy finished runs into a small, public-safe folder for the static showcase site.

Only the files listed here are copied, and reports are rebuilt from named fields, because the
originals contain local file paths. The runs themselves are only read, never changed.

python backend/scripts/export_showcase.py --runs data/outputs --out data/showcase \
    --drone RUN_ID --bananas RUN_ID
"""
from __future__ import annotations

import argparse
import gzip
import json
import shutil
from pathlib import Path

import cv2
import numpy as np

DENSE_POINTS = 400_000
MODELS = {
    "drone": {
        "dataset": "Neighbourhood from a drone",
        "source": "https://github.com/pierotofy/drone_dataset_sheffield_cross",
        "source_name": "Sheffield Cross photos by Piero Toffanin (public domain)",
    },
    "bananas": {
        "dataset": "Bananas on a carpet",
        "source": "https://github.com/pierotofy/dataset_banana",
        "source_name": "Banana photos by Piero Toffanin (MIT)",
    },
}
PLY_TYPES = {"float": "<f4", "double": "<f8", "uchar": "u1", "int": "<i4", "uint": "<u4"}


def read_ply(path: Path) -> tuple[np.ndarray, np.ndarray | None]:
    """Reads the vertices, and triangles if present, of a binary PLY written by the pipeline."""
    with path.open("rb") as file:
        fields: list[tuple[str, str]] = []
        counts: dict[str, int] = {}
        element = ""
        while True:
            line = file.readline()
            if not line:
                raise ValueError(f"{path} has no end of header")
            words = line.decode("ascii").split()
            if words[:1] == ["format"] and words[1] != "binary_little_endian":
                raise ValueError(f"{path} is not a binary little endian PLY")
            if words[:1] == ["element"]:
                element, counts[words[1]] = words[1], int(words[2])
            elif words[:1] == ["property"] and element == "vertex":
                fields.append((words[2], PLY_TYPES[words[1]]))
            elif words == ["end_header"]:
                break
        vertices = np.frombuffer(file.read(np.dtype(fields).itemsize * counts["vertex"]), dtype=fields)
        faces = None
        if counts.get("face"):
            faces = np.frombuffer(file.read(), dtype=[("n", "u1"), ("v", "<i4", 3)], count=counts["face"])
            if not (faces["n"] == 3).all():
                raise ValueError(f"{path} has faces that are not triangles")
        return vertices, faces


def write_ply(path: Path, vertices: np.ndarray, faces: np.ndarray | None) -> None:
    """Writes a gzipped PLY. Positions are rounded to about 1/65000 of the model's size, which packs better."""
    names = [name for name in ("x", "y", "z", "s", "t", "red", "green", "blue") if name in vertices.dtype.names]
    out = np.empty(len(vertices), dtype=[(name, "u1" if name in ("red", "green", "blue") else "<f4") for name in names])
    extent = max(float(np.ptp(vertices[axis])) for axis in "xyz")
    step = 2.0 ** np.floor(np.log2(extent / 65_000))
    for name in names:
        values = vertices[name]
        if name in "xyz":
            values = np.round(values / step) * step
        elif name in "st":
            values = np.round(values * 65_536) / 65_536
        out[name] = values
    header = ["ply", "format binary_little_endian 1.0", f"element vertex {len(out)}"]
    header += [f"property {'uchar' if name in ('red', 'green', 'blue') else 'float'} {name}" for name in names]
    if faces is not None:
        header += [f"element face {len(faces)}", "property list uchar int vertex_indices"]
    data = ("\n".join([*header, "end_header"]) + "\n").encode("ascii") + out.tobytes()
    if faces is not None:
        data += faces.tobytes()
    write_gzip(path, data)


def write_splats(path: Path, splats: np.ndarray) -> None:
    """Writes gzipped Gaussian splats, rounded in steps too small to see so that the file packs better."""
    out = splats.copy()
    turn = np.sqrt(sum(splats[f"rot_{index}"].astype(np.float64) ** 2 for index in range(4)))
    for name in out.dtype.names:
        if name in "xyz":  # Keeps 16 significant bits, so splats near the middle stay precise when others are far away.
            part, power = np.frexp(splats[name])
            out[name] = np.ldexp(np.round(part * 65_536) / 65_536, power)
        elif name.startswith("rot_"):
            out[name] = np.round(splats[name] / turn * 1_024) / 1_024
        else:
            steps = 64 if name.startswith("f_rest_") or name == "opacity" else 256
            out[name] = np.round(splats[name] * steps) / steps
    header = ["ply", "format binary_little_endian 1.0", f"element vertex {len(out)}"]
    header += [f"property float {name}" for name in out.dtype.names]
    write_gzip(path, ("\n".join([*header, "end_header"]) + "\n").encode("ascii") + out.tobytes())


def write_gzip(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.with_name(path.name + ".gz").write_bytes(gzip.compress(data, 9, mtime=0))


def write_json(path: Path, value: object) -> None:
    write_gzip(path, json.dumps(value, separators=(",", ":")).encode())


def write_image(source: Path, target: Path, quality: int, width: int | None = None) -> None:
    """Re-encodes a picture, which also drops any camera or location details stored in it."""
    image = cv2.imread(str(source))
    if image is None:
        raise ValueError(f"Could not read {source}")
    if width and image.shape[1] > width:
        image = cv2.resize(image, (width, round(image.shape[0] * width / image.shape[1])), interpolation=cv2.INTER_AREA)
    target.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(target), image, [cv2.IMWRITE_JPEG_QUALITY, quality, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])


def export_run(name: str, run: Path, out: Path) -> dict[str, object]:
    manifest = json.loads((run / "manifest.json").read_text())
    if manifest["status"] != "succeeded":
        raise ValueError(f"{run.name} did not finish")
    metrics = manifest["metrics"]
    artifacts = ["mesh/textured_mesh.ply", "mesh/texture.jpg", "pointcloud/processed_cloud.ply",
                 "pointcloud/dense_cloud.ply", "pointcloud/pointcloud_report.json", "reconstruction/reconstruction_report.json"]

    write_ply(out / "mesh/textured_mesh.ply", *read_ply(run / "mesh/textured_mesh.ply"))
    write_image(run / "mesh/texture.jpg", out / "mesh/texture.jpg", 82)
    write_ply(out / "pointcloud/processed_cloud.ply", read_ply(run / "pointcloud/processed_cloud.ply")[0], None)

    dense = run / "pointcloud/dense_subject_cloud.ply"
    points, _ = read_ply(dense if dense.is_file() else run / "pointcloud/dense_cloud.ply")
    if len(points) > DENSE_POINTS:
        points = points[np.sort(np.random.default_rng(0).choice(len(points), DENSE_POINTS, replace=False))]
    write_ply(out / "pointcloud/dense_cloud.ply", points, None)

    report = json.loads((run / "pointcloud/pointcloud_report.json").read_text())
    write_json(out / "pointcloud/pointcloud_report.json", {"coordinate_transform_4x4": report["coordinate_transform_4x4"]})
    report = json.loads((run / "reconstruction/reconstruction_report.json").read_text())
    write_json(out / "reconstruction/reconstruction_report.json", {
        "camera_poses": [{key: pose[key] for key in ("camera_id", "camera_from_world_4x4")} for pose in report["camera_poses"]],
        "cameras": [{key: camera[key] for key in ("camera_id", "model", "width", "height", "parameters")} for camera in report["cameras"]],
    })
    for hull in sorted((run / "blender/collision").glob("collision_*.obj")):
        write_gzip(out / "blender/collision" / hull.name, hull.read_bytes())
        artifacts.append(f"blender/collision/{hull.name}")

    splats = None
    if (run / "splats/splats.json").is_file():
        made = json.loads((run / "splats/splats.json").read_text())
        write_splats(out / "splats/scene.ply", read_ply(run / "splats/scene.ply")[0])
        splats = {"file": "splats/scene.ply", "version": made["sha256"][:12], "splat_count": made["splat_count"]}

    if (run / "vehicles/vehicles.json").is_file():
        vehicles = json.loads((run / "vehicles/vehicles.json").read_text())
        photos = []
        for photo in vehicles["photos"]:
            write_image(run / photo["marked_image"], out / photo["marked_image"], 80)
            write_image(run / photo["small_image"], out / photo["small_image"], 75)
            photos.append({key: photo[key] for key in ("photo", "marked_image", "small_image", "placed_in_3d")}
                          | {"vehicles": [{key: item[key] for key in ("class_name", "confidence")} for item in photo["vehicles"]]})
        (out / "vehicles/vehicles.json").write_text(json.dumps({
            "model": {key: vehicles["model"][key] for key in ("name", "source")},
            "photo_count": vehicles["photo_count"],
            "photos_with_vehicles": vehicles["photos_with_vehicles"],
            "photos": photos,
        }))

    return {
        "run_id": name, "status": manifest["status"], **MODELS[name],
        "duration_s": manifest["duration_s"],
        **{key: metrics.get(key) for key in ("registered_images", "registration_rate", "mesh_vertices", "mesh_faces", "dense_point_count",
                                             "sparse_point_count", "simulation_steps", "reprojection_error_px", "collision_component_count")},
        "simulation_passed": json.loads((run / "reports/simulation_report.json").read_text())["status"] == "passed",
        "available_artifacts": artifacts,
        "splats": splats,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    for name in MODELS:
        parser.add_argument(f"--{name}", required=True, metavar="RUN_ID")
    args = parser.parse_args()
    models = args.out / "models"
    if models.exists():
        shutil.rmtree(models)
    summaries = [export_run(name, args.runs / getattr(args, name), models / name) for name in MODELS]
    # The banana photos' licence asks for its notice to travel with them.
    shutil.copyfile(Path(__file__).parents[2] / "docs/images/bananas-LICENSE.txt", args.out / "banana-photos-LICENSE.txt")
    (models / "models.json").write_text(json.dumps(summaries, indent=1))
    size = sum(path.stat().st_size for path in models.rglob("*") if path.is_file())
    print(f"Wrote {len(summaries)} models, {size / 1e6:.1f} MB, to {models}")


if __name__ == "__main__":
    main()
