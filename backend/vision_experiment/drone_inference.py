"""Inference-only VisDrone smoke test using OpenCV's ONNX runtime.

This module is deliberately separate from the Real2Sim reconstruction pipeline.
It does not train or modify a model and adds no runtime dependencies.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import platform
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import psutil
import PIL
from PIL import Image


MODEL_NAME = "YOLOv9-t VisDrone preview"
MODEL_VERSION = "visdrone-yolo9-preview@6e91496"
MODEL_SOURCE = "https://huggingface.co/ander-alvarez/visdrone-yolo9-preview"
MODEL_FILE_SOURCE = (
    "https://huggingface.co/ander-alvarez/visdrone-yolo9-preview/resolve/"
    "6e91496/visdrone.onnx"
)
MODEL_LICENSE = "MIT (model file)"
DATASET_NAME = "Voxel51/VisDrone2019-DET"
DATASET_SOURCE = "https://huggingface.co/datasets/Voxel51/VisDrone2019-DET"
DATASET_REVISION = "3c3b9e9bd44c91121c1fc19fce428f0e6b71bba2"
DATASET_LICENSE = "CC BY-NC-SA 3.0 (mirror card); local non-commercial smoke test"
CLASS_NAMES = (
    "pedestrian",
    "people",
    "bicycle",
    "car",
    "van",
    "truck",
    "tricycle",
    "awning-tricycle",
    "bus",
    "motor",
)
INPUT_SIZE = 384

LOG = logging.getLogger("drone_inference")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _copy_immutable(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        if sha256_file(source) != sha256_file(destination):
            raise FileExistsError(f"Refusing to replace different run artifact: {destination}")
        return
    shutil.copy2(source, destination)


def validate_image(path: Path) -> tuple[np.ndarray, dict[str, Any]]:
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f"Image is missing or empty: {path}")
    with Image.open(path) as image:
        image_format = image.format
        width, height = image.size
        exif_entries = len(image.getexif())
        image.verify()
    decoded = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if decoded is None:
        raise ValueError(f"OpenCV could not decode image: {path}")
    if min(width, height) <= 0 or decoded.shape[:2] != (height, width):
        raise ValueError("Image dimensions are invalid or inconsistent between decoders")
    gray = cv2.cvtColor(decoded, cv2.COLOR_BGR2GRAY)
    blur_variance = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    return decoded, {
        "integrity": "passed",
        "format": image_format,
        "width": int(width),
        "height": int(height),
        "channels_decoded": int(decoded.shape[2]),
        "file_size_bytes": int(path.stat().st_size),
        "sha256": sha256_file(path),
        "exif_entry_count": int(exif_entries),
        "laplacian_variance": blur_variance,
        "blur_assessment": "measured; no pass/fail threshold applied",
    }


def letterbox_bgr(image: np.ndarray, size: int = INPUT_SIZE) -> tuple[np.ndarray, float, dict[str, int]]:
    """Resize with aspect ratio preserved and LibreYOLO-style top-left padding."""
    height, width = image.shape[:2]
    if min(height, width, size) <= 0:
        raise ValueError("Image and target dimensions must be positive")
    scale = min(size / width, size / height)
    resized_width = max(1, int(round(width * scale)))
    resized_height = max(1, int(round(height * scale)))
    resized = cv2.resize(image, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[:resized_height, :resized_width] = resized
    blob = cv2.dnn.blobFromImage(canvas, scalefactor=1.0 / 255.0,
                                 size=(size, size), swapRB=True, crop=False)
    return blob, scale, {
        "input_width": size,
        "input_height": size,
        "resized_width": resized_width,
        "resized_height": resized_height,
        "pad_left": 0,
        "pad_top": 0,
        "pad_right": size - resized_width,
        "pad_bottom": size - resized_height,
    }


def _iou_one_to_many(box: np.ndarray, others: np.ndarray) -> np.ndarray:
    left_top = np.maximum(box[:2], others[:, :2])
    right_bottom = np.minimum(box[2:], others[:, 2:])
    intersection_size = np.maximum(0.0, right_bottom - left_top)
    intersection = intersection_size[:, 0] * intersection_size[:, 1]
    box_area = max(0.0, box[2] - box[0]) * max(0.0, box[3] - box[1])
    other_area = np.maximum(0.0, others[:, 2] - others[:, 0]) * np.maximum(
        0.0, others[:, 3] - others[:, 1]
    )
    return intersection / np.maximum(box_area + other_area - intersection, 1e-12)


def decode_detections(
    output: np.ndarray,
    image_width: int,
    image_height: int,
    scale: float,
    confidence_threshold: float = 0.25,
    nms_iou_threshold: float = 0.45,
) -> list[dict[str, Any]]:
    """Decode YOLOv9 raw-head output (xyxy + ten class scores) to source pixels."""
    if output.ndim == 3 and output.shape[0] == 1:
        output = output[0]
    if output.ndim != 2:
        raise ValueError(f"Expected a 2-D or singleton-batch output, got {output.shape}")
    if output.shape[0] == len(CLASS_NAMES) + 4:
        rows = output.T
    elif output.shape[1] == len(CLASS_NAMES) + 4:
        rows = output
    else:
        raise ValueError(f"Unexpected model output layout: {output.shape}")
    if not np.isfinite(rows).all():
        raise ValueError("Model output contains non-finite values")
    coords = rows[:, :4].astype(np.float32, copy=False)
    class_scores = rows[:, 4:].astype(np.float32, copy=False)
    if class_scores.min(initial=0.0) < -1e-5 or class_scores.max(initial=0.0) > 1.00001:
        raise ValueError("Model class scores are outside the expected probability range [0, 1]")
    labels = class_scores.argmax(axis=1)
    scores = class_scores[np.arange(len(rows)), labels]
    candidate_indices = np.flatnonzero(scores >= confidence_threshold)
    if len(candidate_indices) == 0:
        return []

    # The exported model head returns xyxy in 384-canvas coordinates. Its
    # letterbox mode pads on the right/bottom, so scale is the only inverse map.
    boxes = coords[candidate_indices] / float(scale)
    boxes[:, [0, 2]] = np.clip(boxes[:, [0, 2]], 0, image_width)
    boxes[:, [1, 3]] = np.clip(boxes[:, [1, 3]], 0, image_height)
    candidate_scores = scores[candidate_indices]
    candidate_labels = labels[candidate_indices]
    valid = (boxes[:, 2] > boxes[:, 0]) & (boxes[:, 3] > boxes[:, 1])
    boxes, candidate_scores, candidate_labels = boxes[valid], candidate_scores[valid], candidate_labels[valid]

    kept: list[int] = []
    for class_id in np.unique(candidate_labels):
        class_indices = np.flatnonzero(candidate_labels == class_id)
        order = class_indices[np.argsort(-candidate_scores[class_indices], kind="stable")]
        while order.size:
            current = int(order[0])
            kept.append(current)
            if order.size == 1:
                break
            overlaps = _iou_one_to_many(boxes[current], boxes[order[1:]])
            order = order[1:][overlaps <= nms_iou_threshold]
    kept.sort(key=lambda index: (-float(candidate_scores[index]), int(candidate_labels[index])))
    return [
        {
            "class_id": int(candidate_labels[index]),
            "class_name": CLASS_NAMES[int(candidate_labels[index])],
            "confidence": round(float(candidate_scores[index]), 6),
            "bbox_xyxy_pixels": [round(float(value), 2) for value in boxes[index]],
        }
        for index in kept
    ]


def annotate_image(image: np.ndarray, detections: list[dict[str, Any]]) -> np.ndarray:
    annotated = image.copy()
    thickness = max(2, round(min(image.shape[:2]) / 540))
    font_scale = max(0.5, min(image.shape[:2]) / 1800.0)
    for detection in detections:
        x1, y1, x2, y2 = [int(round(value)) for value in detection["bbox_xyxy_pixels"]]
        color = tuple(int(value) for value in (
            (37 * (detection["class_id"] + 1) + 50) % 200 + 55,
            (89 * (detection["class_id"] + 3) + 30) % 200 + 55,
            (131 * (detection["class_id"] + 5) + 20) % 200 + 55,
        ))
        cv2.rectangle(annotated, (x1, y1), (x2, y2), color, thickness, cv2.LINE_AA)
        label = f"{detection['class_name']} {detection['confidence']:.2f}"
        (text_width, text_height), baseline = cv2.getTextSize(
            label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, thickness
        )
        label_top = max(0, y1 - text_height - baseline - 3)
        cv2.rectangle(annotated, (x1, label_top),
                      (min(image.shape[1] - 1, x1 + text_width + 4), y1), color, -1)
        cv2.putText(annotated, label, (x1 + 2, max(text_height, y1 - baseline - 2)),
                    cv2.FONT_HERSHEY_SIMPLEX, font_scale, (255, 255, 255),
                    thickness, cv2.LINE_AA)
    return annotated


def _peak_rss_bytes() -> int | None:
    try:
        import resource

        peak = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        return peak if sys.platform == "darwin" else peak * 1024
    except (ImportError, AttributeError, OSError):
        return None


def _json_write(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(json.dumps(payload, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")


def _markdown_report(manifest: dict[str, Any]) -> str:
    detections = manifest["predictions"]["detections"]
    lines = [
        "# Drone image inference smoke test",
        "",
        f"- Status: **{manifest['status']}**",
        f"- Image: `{manifest['input']['filename']}` ({manifest['input']['width']}×{manifest['input']['height']}, {manifest['input']['format']})",
        f"- Dataset: [{DATASET_NAME}]({DATASET_SOURCE}), one image, no labels exposed by the selected viewer row",
        f"- Model: [{MODEL_NAME}]({MODEL_SOURCE}), {MODEL_VERSION}; drone-specific VisDrone fine-tune; model file license {MODEL_LICENSE}",
        f"- Detections at confidence ≥ {manifest['configuration']['confidence_threshold']:.2f}: **{len(detections)}**",
        f"- Segmentation: not performed (detection-only ONNX checkpoint)",
        f"- Quantitative evaluation: unavailable; no ground-truth annotation was supplied for this image",
        "",
        "## Predicted objects",
        "",
    ]
    if detections:
        lines += ["| Class | Confidence | Box (x1, y1, x2, y2), source-image pixels |", "|---|---:|---|"]
        for detection in detections:
            box = ", ".join(f"{value:.2f}" for value in detection["bbox_xyxy_pixels"])
            lines.append(f"| {detection['class_name']} | {detection['confidence']:.3f} | `{box}` |")
    else:
        lines.append("No detections passed the configured confidence threshold.")
    lines += [
        "",
        "## Timing and resources",
        "",
        f"- Model load: {manifest['timings_seconds']['model_load']:.4f} s",
        f"- Preprocessing: {manifest['timings_seconds']['preprocessing']:.4f} s",
        f"- Forward pass: {manifest['timings_seconds']['forward_inference']:.4f} s",
        f"- Postprocessing: {manifest['timings_seconds']['postprocessing']:.4f} s",
        f"- Total wall time: {manifest['timings_seconds']['total_wall']:.4f} s",
        f"- Process RSS: {manifest['resources']['rss_before_bytes'] / 1048576:.1f} MiB before, {manifest['resources']['rss_after_bytes'] / 1048576:.1f} MiB after",
        f"- Peak process RSS reported by OS: {manifest['resources']['peak_rss_bytes'] / 1048576:.1f} MiB",
        "",
        "## Interpretation and limits",
        "",
        "This establishes that the local OpenCV ONNX path loads and runs on a real overhead drone image and produces structurally valid detections. It does not measure accuracy, prove generalization, or establish reconstruction quality. The model card reports an empty metrics object; this run does not infer model quality from visual predictions.",
        "The image is from a mirror whose card states CC BY-NC-SA 3.0; this local smoke test is non-commercial. The model checkpoint is separately licensed MIT.",
        "",
        "## Artifacts",
        "",
        "- `input/0000001_02999_d_0000005.jpg` — exact input copy",
        "- `annotated.jpg` — detector output visualization",
        "- `predictions.json` — machine-readable output",
        "- `manifest.json` — configuration, checksums, timing, resource and evaluation record",
        "- `model_info.json` — model/checkpoint information",
        "- `validation.json` — input and output validation checks",
        "- `execution.log` — execution log",
        "",
    ]
    return "\n".join(lines)


def run_inference(
    image_path: Path,
    model_path: Path,
    output_dir: Path,
    confidence_threshold: float = 0.25,
    nms_iou_threshold: float = 0.45,
) -> dict[str, Any]:
    image_path, model_path, output_dir = image_path.resolve(), model_path.resolve(), output_dir.resolve()
    if not image_path.is_file() or not model_path.is_file():
        raise FileNotFoundError("Both --image and --model must point to existing files")
    if not 0 <= confidence_threshold <= 1 or not 0 <= nms_iou_threshold <= 1:
        raise ValueError("Confidence and NMS thresholds must be in [0, 1]")
    output_dir.mkdir(parents=True, exist_ok=True)
    log_path = output_dir / "execution.log"
    if log_path.exists() or any((output_dir / name).exists() for name in (
        "annotated.jpg", "predictions.json", "manifest.json", "inference_report.md", "validation.json", "model_info.json"
    )):
        raise FileExistsError(f"Run output already exists; refusing to overwrite it: {output_dir}")
    handler = logging.FileHandler(log_path, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)sZ %(levelname)s %(message)s", datefmt="%Y-%m-%dT%H:%M:%S"))
    LOG.addHandler(handler)
    LOG.setLevel(logging.INFO)

    started_at = datetime.now(timezone.utc).isoformat()
    process = psutil.Process(os.getpid())
    rss_before = int(process.memory_info().rss)
    cpu_before = process.cpu_times()
    start_total = time.perf_counter()
    warnings: list[str] = []
    try:
        run_image = output_dir / "input" / image_path.name
        run_model = output_dir / "model" / model_path.name
        _copy_immutable(image_path, run_image)
        _copy_immutable(model_path, run_model)
        LOG.info("Starting inference-only run with input=%s model=%s", run_image, run_model)

        source_image, image_validation = validate_image(run_image)
        if image_validation["format"] != "JPEG":
            warnings.append(f"Input format is {image_validation['format']}, not JPEG")
        model_load_start = time.perf_counter()
        net = cv2.dnn.readNetFromONNX(str(run_model))
        net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
        model_load_seconds = time.perf_counter() - model_load_start
        LOG.info("Loaded ONNX checkpoint on OpenCV CPU in %.6f s", model_load_seconds)

        preprocessing_start = time.perf_counter()
        blob, scale, preprocessing = letterbox_bgr(source_image)
        preprocessing_seconds = time.perf_counter() - preprocessing_start
        net.setInput(blob)
        inference_start = time.perf_counter()
        raw_output = net.forward()
        forward_seconds = time.perf_counter() - inference_start
        postprocess_start = time.perf_counter()
        detections = decode_detections(raw_output, image_validation["width"], image_validation["height"],
                                       scale, confidence_threshold, nms_iou_threshold)
        postprocessing_seconds = time.perf_counter() - postprocess_start
        annotated = annotate_image(source_image, detections)
        annotated_path = output_dir / "annotated.jpg"
        if not cv2.imwrite(str(annotated_path), annotated, [cv2.IMWRITE_JPEG_QUALITY, 92]):
            raise OSError(f"Could not write annotated image: {annotated_path}")
        annotation_seconds = time.perf_counter() - postprocess_start - postprocessing_seconds

        prediction_payload = {
            "image": {
                "filename": run_image.name,
                "sha256": image_validation["sha256"],
                "width": image_validation["width"],
                "height": image_validation["height"],
                "coordinate_format": "xyxy pixels in original image, origin at top-left",
            },
            "model": {"name": MODEL_NAME, "version": MODEL_VERSION, "checkpoint_sha256": sha256_file(run_model)},
            "configuration": {"confidence_threshold": confidence_threshold,
                              "class_aware_nms_iou_threshold": nms_iou_threshold},
            "detections": detections,
        }
        prediction_path = output_dir / "predictions.json"
        _json_write(prediction_path, prediction_payload)

        rss_after = int(process.memory_info().rss)
        cpu_after = process.cpu_times()
        peak_rss = _peak_rss_bytes()
        resources: dict[str, Any] = {
            "rss_before_bytes": rss_before,
            "rss_after_bytes": rss_after,
            "rss_delta_bytes": rss_after - rss_before,
            "peak_rss_bytes": peak_rss if peak_rss is not None else rss_after,
            "cpu_user_seconds": float(cpu_after.user - cpu_before.user),
            "cpu_system_seconds": float(cpu_after.system - cpu_before.system),
            "opencv_thread_count": int(cv2.getNumThreads()),
            "measurement_scope": "inference process; peak RSS is process lifetime peak reported by OS",
        }
        timings = {
            "model_load": model_load_seconds,
            "preprocessing": preprocessing_seconds,
            "forward_inference": forward_seconds,
            "postprocessing": postprocessing_seconds,
            "annotation_write": annotation_seconds,
            "total_wall": time.perf_counter() - start_total,
        }
        model_info = {
            "name": MODEL_NAME,
            "version": MODEL_VERSION,
            "task": "object detection",
            "domain": "VisDrone2019-DET aerial imagery; drone-specific fine-tuned checkpoint",
            "source": MODEL_SOURCE,
            "checkpoint_source": MODEL_FILE_SOURCE,
            "checkpoint_sha256": sha256_file(run_model),
            "checkpoint_size_bytes": int(run_model.stat().st_size),
            "license": MODEL_LICENSE,
            "architecture": "YOLOv9-t",
            "input_tensor": {"name": "images", "shape": [1, 3, INPUT_SIZE, INPUT_SIZE],
                             "dtype": "float32", "range": [0.0, 1.0]},
            "output_layout": "[1, 4 + 10, candidates]: xyxy in input-canvas pixels followed by class probabilities",
            "class_names": list(CLASS_NAMES),
            "model_card_training": {"dataset": DATASET_NAME, "reported_epochs": 5,
                                    "reported_input_size": INPUT_SIZE, "reported_metrics": {}},
        }
        manifest = {
            "schema_version": "1.0",
            "run_id": output_dir.name,
            "status": "completed_smoke_test",
            "started_at_utc": started_at,
            "finished_at_utc": datetime.now(timezone.utc).isoformat(),
            "objective": "one-image inference smoke test; no training or fine-tuning",
            "dataset": {"name": DATASET_NAME, "source": DATASET_SOURCE,
                        "source_revision": DATASET_REVISION, "split": "train viewer row 0",
                        "license": DATASET_LICENSE,
                        "annotation_available_for_selected_row": False,
                        "annotation_note": "The selected dataset viewer row exposes image pixels only."},
            "input": {**image_validation, "filename": run_image.name,
                      "source_relative_to_project": str(image_path.relative_to(Path.cwd()))
                      if image_path.is_relative_to(Path.cwd()) else str(image_path),
                      "artifact_path": str(run_image.relative_to(output_dir))},
            "model": model_info,
            "configuration": {"preprocessing": {**preprocessing, "method": "aspect-preserving letterbox",
                                                    "padding_color_bgr": [114, 114, 114],
                                                    "padding_alignment": "top-left",
                                                    "channel_order": "RGB tensor via BGR-to-RGB swap",
                                                    "normalization": "float32 / 255"},
                             "confidence_threshold": confidence_threshold,
                             "nms_iou_threshold": nms_iou_threshold,
                             "nms_mode": "class-aware",
                             "opencv_backend": "DNN_BACKEND_OPENCV",
                             "opencv_target": "DNN_TARGET_CPU"},
            "predictions": {"count": len(detections), "class_counts": {
                name: sum(1 for item in detections if item["class_name"] == name) for name in CLASS_NAMES
            }, "detections": detections},
            "segmentation": {"status": "not_performed", "reason": "Checkpoint exports object detection boxes and class scores only."},
            "evaluation": {"status": "not_available", "metrics": None,
                           "reason": "No compatible ground-truth annotations were exposed for the selected image."},
            "generalization_claim": "none; one unlabelled image cannot establish accuracy or generalization",
            "timings_seconds": timings,
            "resources": resources,
            "software": {"python": sys.version, "platform": platform.platform(),
                         "opencv": cv2.__version__, "numpy": np.__version__,
                         "pillow": PIL.__version__, "psutil": psutil.__version__},
            "artifacts": {"input_image": "input/" + run_image.name,
                          "model_copy": "model/" + run_model.name,
                          "annotated_image": "annotated.jpg", "predictions": "predictions.json",
                          "model_info": "model_info.json", "validation": "validation.json",
                          "report": "inference_report.md", "log": "execution.log"},
            "warnings": warnings,
            "errors": [],
        }
        validation = {
            "status": "passed",
            "checks": {
                "model_loaded": True,
                "image_integrity_and_decode": True,
                "preprocessing_tensor_shape": list(blob.shape) == [1, 3, INPUT_SIZE, INPUT_SIZE],
                "inference_output_shape": list(raw_output.shape),
                "prediction_json_round_trip": json.loads(prediction_path.read_text(encoding="utf-8")) == prediction_payload,
                "all_confidences_finite_in_range": all(np.isfinite(item["confidence"]) and 0 <= item["confidence"] <= 1 for item in detections),
                "all_boxes_finite_positive_and_clipped": all(
                    len(item["bbox_xyxy_pixels"]) == 4
                    and np.isfinite(item["bbox_xyxy_pixels"]).all()
                    and 0 <= item["bbox_xyxy_pixels"][0] < item["bbox_xyxy_pixels"][2] <= image_validation["width"]
                    and 0 <= item["bbox_xyxy_pixels"][1] < item["bbox_xyxy_pixels"][3] <= image_validation["height"]
                    for item in detections
                ),
                "annotated_image_exists_and_decodes": annotated_path.is_file()
                and cv2.imread(str(annotated_path), cv2.IMREAD_COLOR) is not None,
            },
            "detection_count": len(detections),
        }
        if not all(value is True or (isinstance(value, list) and value) for value in validation["checks"].values()):
            raise RuntimeError(f"Output validation failed: {validation['checks']}")
        _json_write(output_dir / "model_info.json", model_info)
        _json_write(output_dir / "validation.json", validation)
        (output_dir / "inference_report.md").write_text(_markdown_report(manifest), encoding="utf-8")
        _json_write(output_dir / "manifest.json", manifest)
        LOG.info("Completed: detections=%d forward_seconds=%.6f", len(detections), forward_seconds)
        return manifest
    except Exception:
        LOG.exception("Drone inference run failed")
        raise
    finally:
        LOG.removeHandler(handler)
        handler.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True, type=Path, help="Input drone image")
    parser.add_argument("--model", required=True, type=Path, help="Compatible YOLOv9 VisDrone ONNX checkpoint")
    parser.add_argument("--output-dir", required=True, type=Path, help="New isolated run directory")
    parser.add_argument("--confidence", type=float, default=0.25, help="Minimum class score (default: 0.25)")
    parser.add_argument("--nms-iou", type=float, default=0.45, help="Class-aware NMS IoU threshold (default: 0.45)")
    args = parser.parse_args(argv)
    manifest = run_inference(args.image, args.model, args.output_dir, args.confidence, args.nms_iou)
    print(json.dumps({"status": manifest["status"], "run_dir": str(args.output_dir.resolve()),
                      "detection_count": manifest["predictions"]["count"],
                      "forward_inference_seconds": manifest["timings_seconds"]["forward_inference"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
