"""Mark vehicles in the photos of a finished reconstruction run with the pre-trained VisDrone detector.

Inference only: nothing is trained. Large drone photos are read in overlapping tiles, because the
model sees 384 x 384 pixels and a parked car would shrink to a few pixels in a whole photo.
Results go to `vehicles/` inside the run; no other file of the run is changed.
"""

from __future__ import annotations

import argparse
import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .drone_inference import (CLASS_NAMES, INPUT_SIZE, MODEL_LICENSE, MODEL_NAME, MODEL_SOURCE, MODEL_VERSION,
                              _iou_one_to_many, _json_write, _peak_rss_bytes, decode_detections,
                              letterbox_bgr, sha256_file)

# Box colours are BGR. Boxes carry no text, which would hide the next car in a full car park.
VEHICLES = {"car": (64, 170, 242), "van": (240, 200, 60), "truck": (90, 90, 240), "bus": (200, 90, 200)}


def tile_origins(length: int, tile: int, overlap: float) -> list[int]:
    """Start positions of tiles that cover `length` pixels, the last one flush with the edge."""
    if length <= tile:
        return [0]
    step = max(1, int(tile * (1 - overlap)))
    return sorted({*range(0, length - tile, step), length - tile})


def merge_vehicles(boxes: list[dict[str, Any]], limit: float = 0.45) -> list[dict[str, Any]]:
    """One box per vehicle: tiles overlap, and the model may call the same vehicle a car and a van."""
    remaining = sorted(boxes, key=lambda item: -item["confidence"])
    kept: list[dict[str, Any]] = []
    while remaining:
        best = remaining.pop(0)
        kept.append(best)
        if not remaining:
            break
        box = np.asarray(best["bbox_xyxy_pixels"], dtype=np.float32)
        others = np.asarray([item["bbox_xyxy_pixels"] for item in remaining], dtype=np.float32)
        shared = (np.maximum(0, np.minimum(box[2:], others[:, 2:]) - np.maximum(box[:2], others[:, :2]))).prod(axis=1)
        smaller = np.minimum((box[2:] - box[:2]).prod(), (others[:, 2:] - others[:, :2]).prod(axis=1))
        # A vehicle cut by a tile edge gives a part-box, which lies inside the full one.
        same = (_iou_one_to_many(box, others) > limit) | (shared / np.maximum(smaller, 1e-6) > 0.7)
        remaining = [item for item, repeat in zip(remaining, same) if not repeat]
    return kept


def draw_boxes(image: np.ndarray, vehicles: list[dict[str, Any]]) -> np.ndarray:
    marked = image.copy()
    thickness = max(2, round(max(image.shape[:2]) / 500))
    for item in vehicles:
        x1, y1, x2, y2 = (int(round(value)) for value in item["bbox_xyxy_pixels"])
        cv2.rectangle(marked, (x1, y1), (x2, y2), VEHICLES[item["class_name"]], thickness, cv2.LINE_AA)
    return marked


def find_vehicles(net, image: np.ndarray, tiles: tuple[int, ...], overlap: float, confidence: float,
                  min_pixels: float = 0.0, classes: tuple[str, ...] = tuple(VEHICLES)) -> list[dict[str, Any]]:
    height, width = image.shape[:2]
    found: list[dict[str, Any]] = []
    # Several tile sizes, because the model finds a vehicle best at the size it was trained on.
    for tile in tiles:
        for top in tile_origins(height, tile, overlap):
            for left in tile_origins(width, tile, overlap):
                part = image[top:top + tile, left:left + tile]
                blob, scale, _ = letterbox_bgr(part)
                net.setInput(blob)
                for item in decode_detections(net.forward(), part.shape[1], part.shape[0], scale, confidence):
                    if item["class_name"] in classes:
                        x1, y1, x2, y2 = item["bbox_xyxy_pixels"]
                        item["bbox_xyxy_pixels"] = [round(x1 + left, 2), round(y1 + top, 2),
                                                    round(x2 + left, 2), round(y2 + top, 2)]
                        found.append(item)
    # The size check comes last: a small part-box must first be matched with the full box of its vehicle.
    return [item for item in merge_vehicles(found)
            if max(item["bbox_xyxy_pixels"][2] - item["bbox_xyxy_pixels"][0],
                   item["bbox_xyxy_pixels"][3] - item["bbox_xyxy_pixels"][1]) >= min_pixels]


def mark_run(run_root: Path, model_path: Path, tiles: tuple[int, ...] = (2000, 1500, 1000), overlap: float = 0.25,
             confidence: float = 0.35, min_pixels: float = 0.0, classes: tuple[str, ...] = tuple(VEHICLES),
             preview_width: int = 1600) -> dict[str, Any]:
    if not classes or not set(classes) <= set(VEHICLES):
        raise ValueError(f"classes must be some of {', '.join(VEHICLES)}")
    if not 0 <= confidence <= 1 or not 0 <= overlap < 1 or not tiles or min(tiles) < INPUT_SIZE:
        raise ValueError(f"confidence must be in [0, 1], overlap in [0, 1) and every tile at least {INPUT_SIZE}")
    report_path = run_root / "reports" / "input_report.json"
    if not report_path.is_file():
        raise FileNotFoundError(f"No finished run at {run_root}")
    output = run_root / "vehicles"
    if output.exists():
        raise FileExistsError(f"{output} already exists; move it away to mark the photos again")
    records = [r for r in json.loads(report_path.read_text(encoding="utf-8"))["image_records"] if r.get("processed_path")]
    sfm = json.loads((run_root / "reconstruction" / "reconstruction_report.json").read_text(encoding="utf-8"))
    placed = set(sfm["registered_images"])
    originals = {path.name: path for path in (run_root / "input").rglob("*") if path.is_file()}

    partial = run_root / ".vehicles-partial"
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir()
    started = time.perf_counter()
    net = cv2.dnn.readNetFromONNX(str(model_path))
    net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    photos = []
    for record in records:
        photo_path = originals.get(record["path"], run_root / record["processed_path"])
        image = cv2.imread(str(photo_path), cv2.IMREAD_COLOR)
        if image is None:
            raise OSError(f"Could not read {photo_path}")
        photo_started = time.perf_counter()
        vehicles = find_vehicles(net, image, tiles, overlap, confidence, min_pixels, classes)
        seconds = time.perf_counter() - photo_started
        marked = draw_boxes(image, vehicles)
        height, width = image.shape[:2]
        size = (preview_width, round(height * preview_width / width))
        if width > preview_width:
            marked = cv2.resize(marked, size, interpolation=cv2.INTER_AREA)
        name = f"{Path(record['path']).stem}.jpg"
        if not cv2.imwrite(str(partial / name), marked, [cv2.IMWRITE_JPEG_QUALITY, 88]):
            raise OSError(f"Could not write {name}")
        small = cv2.resize(marked, (240, round(height * 240 / width)), interpolation=cv2.INTER_AREA)
        if not cv2.imwrite(str(partial / f"small-{name}"), small, [cv2.IMWRITE_JPEG_QUALITY, 80]):
            raise OSError(f"Could not write small-{name}")
        photos.append({"photo": record["path"], "marked_image": f"vehicles/{name}",
                       "small_image": f"vehicles/small-{name}", "width": width, "height": height,
                       "placed_in_3d": Path(record["processed_path"]).name in placed, "seconds": round(seconds, 3),
                       "vehicles": vehicles})
    counts = {name: sum(v["class_name"] == name for p in photos for v in p["vehicles"]) for name in classes}
    peak = _peak_rss_bytes()
    result = {
        "schema_version": 1, "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "model": {"name": MODEL_NAME, "version": MODEL_VERSION, "source": MODEL_SOURCE, "license": MODEL_LICENSE,
                  "checkpoint_sha256": sha256_file(model_path), "pre_trained": True, "trained_here": False,
                  "all_classes": list(CLASS_NAMES)},
        "settings": {"tile_pixels": list(tiles), "tile_overlap": overlap, "confidence": confidence,
                     "smallest_box_pixels": min_pixels, "classes_kept": list(classes)},
        "note": ("Boxes are the pre-trained model's guesses and were not checked against labels. "
                 "The same vehicle is counted once in every photo it appears in, so the total is not a number of vehicles."),
        "photo_count": len(photos), "photos_with_vehicles": sum(bool(p["vehicles"]) for p in photos),
        "boxes_total": sum(counts.values()), "boxes_by_class": counts,
        "duration_s": round(time.perf_counter() - started, 2),
        "peak_memory_mb": round(peak / 1024 ** 2, 1) if peak else None, "photos": photos,
    }
    _json_write(partial / "vehicles.json", result)
    partial.rename(output)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True, type=Path, help="Finished run, such as data/outputs/<run_id>")
    parser.add_argument("--model", required=True, type=Path, help="Pre-trained YOLOv9 VisDrone ONNX checkpoint")
    parser.add_argument("--tiles", type=int, nargs="+", default=[2000, 1500, 1000], help="Tile sizes in photo pixels")
    parser.add_argument("--confidence", type=float, default=0.35)
    parser.add_argument("--min-pixels", type=float, default=0.0,
                        help="Drop boxes whose longer side is below this, such as the size of 2.4 m on the ground")
    parser.add_argument("--classes", nargs="+", choices=list(VEHICLES), default=list(VEHICLES),
                        help="Kinds of vehicle to mark")
    args = parser.parse_args(argv)
    result = mark_run(args.run_dir.resolve(), args.model.resolve(), tiles=tuple(args.tiles), confidence=args.confidence,
                      min_pixels=args.min_pixels, classes=tuple(args.classes))
    print(json.dumps({key: value for key, value in result.items() if key != "photos"}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
