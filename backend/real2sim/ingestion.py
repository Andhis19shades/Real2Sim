from __future__ import annotations

import hashlib
import json
import math
import shutil
import subprocess
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from .common import run_command, sha256_file, write_json
from .config import PipelineConfig

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}
VIDEO_SUFFIXES = {".mp4", ".mov"}


def _safe_extract(archive: Path, destination: Path) -> None:
    destination = destination.resolve()
    if not zipfile.is_zipfile(archive):
        raise ValueError(f"{archive.name} is not a readable ZIP file. Compress the photos again and upload the new ZIP.")
    with zipfile.ZipFile(archive) as zf:
        bad_member = zf.testzip()
        if bad_member:
            raise ValueError(f"Corrupt ZIP member: {bad_member}")
        for info in zf.infolist():
            member = PurePosixPath(info.filename)
            if member.is_absolute() or ".." in member.parts:
                raise ValueError(f"Unsafe ZIP path: {info.filename}")
            target = (destination / Path(*member.parts)).resolve()
            if target != destination and destination not in target.parents:
                raise ValueError(f"Unsafe ZIP path: {info.filename}")
        zf.extractall(destination)


def _probe_video(path: Path, logger) -> dict[str, Any]:
    import shutil
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe is required for video input")
    result = run_command([ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames,duration", "-of", "json", str(path)],
                         timeout=45, logger=logger)
    parsed = json.loads(result.stdout)
    streams = parsed.get("streams", [])
    if not streams:
        raise ValueError(f"No video stream found in {path.name}")
    stream = streams[0]
    rate = stream.get("avg_frame_rate", "0/1").split("/")
    fps = (float(rate[0]) / float(rate[1])) if len(rate) == 2 and float(rate[1]) else 0.0
    return {"width": int(stream.get("width", 0)), "height": int(stream.get("height", 0)),
            "fps": fps, "frame_count": int(stream["nb_frames"]) if str(stream.get("nb_frames", "")).isdigit() else None,
            "duration_s": float(stream["duration"]) if stream.get("duration") else None}


def _sharpest_frames(path: Path, info: dict[str, Any], config: PipelineConfig, ffmpeg: str, logger) -> tuple[float, list[int]] | None:
    """Split the whole video into equal time slots and pick the sharpest frame of each.

    Returns the sampling rate and frame numbers at that rate, or None when the length is unknown."""
    duration = info["duration_s"] or (info["frame_count"] / info["fps"] if info["frame_count"] and info["fps"] else None)
    if not duration:
        return None
    # Short clips get at least 40 frames, and long ones are covered to the end instead of being cut off.
    slots = int(min(config.max_frames, max(duration * config.max_video_fps, min(40.0, duration * 4))))
    if slots < 1:
        return None
    rate = min(8 * slots / duration, info["fps"] or 30.0)
    width = 480
    height = max(2, round(width * info["height"] / max(1, info["width"]) / 2) * 2)
    # The scan needs fixed-size frames; stretching does not matter because frames are only compared with their neighbours.
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(path), "-vf",
               f"fps={rate:.6f},scale={width}:{height},format=gray", "-f", "rawvideo", "-"]
    logger.info("$ %s", " ".join(command))
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    scores: list[float] = []
    try:
        while len(block := process.stdout.read(width * height)) == width * height:
            scores.append(float(cv2.Laplacian(np.frombuffer(block, np.uint8).reshape(height, width), cv2.CV_64F).var()))
    finally:
        process.stdout.close()
        if process.wait() and not scores:
            raise RuntimeError(f"ffmpeg could not read the video {path.name}")
    edges = np.linspace(0, len(scores), min(slots, len(scores)) + 1).astype(int)
    return rate, [int(start + np.argmax(scores[start:end])) for start, end in zip(edges[:-1], edges[1:]) if end > start]


def _extract_video(path: Path, destination: Path, config: PipelineConfig, logger) -> tuple[list[Path], dict[str, Any]]:
    import shutil
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required for video input")
    info = _probe_video(path, logger)
    destination.mkdir(parents=True, exist_ok=True)
    scale = config.max_image_dimension
    pattern = destination / "frame_%06d.jpg"
    chosen = _sharpest_frames(path, info, config, ffmpeg, logger)
    if chosen:
        rate, numbers = chosen
        sampling = f"fps={rate:.6f},select='{'+'.join(f'eq(n,{number})' for number in numbers)}'"
        info["frame_selection"] = {"method": "sharpest frame of each time slot", "compared_fps": rate}
    else:
        sampling = f"fps={config.max_video_fps}"
        info["frame_selection"] = {"method": "fixed rate"}
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(path), "-fps_mode", "passthrough", "-vf",
               f"{sampling},scale='min({scale},iw)':-2:force_original_aspect_ratio=decrease",
               "-frames:v", str(config.max_frames), "-q:v", "2", "-y", str(pattern)]
    run_command(command, timeout=1800, logger=logger)
    return sorted(destination.glob("frame_*.jpg")), info


def _gps_from_exif(exif: dict[Any, Any]) -> dict[str, float] | None:
    try:
        gps = exif.get_ifd(34853) if hasattr(exif, "get_ifd") else exif.get(34853)
        if not gps:
            return None
        def coordinate(values):
            return float(values[0]) + float(values[1]) / 60.0 + float(values[2]) / 3600.0
        lat, lon = coordinate(gps[2]), coordinate(gps[4])
        if gps.get(1) == "S": lat = -lat
        if gps.get(3) == "W": lon = -lon
        return {"latitude": lat, "longitude": lon}
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        return None


def _metadata(path: Path) -> dict[str, Any]:
    with Image.open(path) as image:
        image = ImageOps.exif_transpose(image)
        exif = image.getexif()
        focal = exif.get(37386)
        if hasattr(focal, "numerator") and focal.denominator:
            focal = float(focal)
        return {"width": image.width, "height": image.height, "format": path.suffix.lower().lstrip("."),
                "camera_model": exif.get(272), "camera_make": exif.get(271),
                "focal_length_mm": float(focal) if focal is not None else None,
                "focal_length_35mm": exif.get(41989), "gps": _gps_from_exif(exif),
                "datetime": exif.get(36867)}


def _lens(path: Path) -> dict[str, Any] | None:
    """Which camera and focal length took a photo, or None when the file does not say.

    `focal_ratio` is the focal length divided by the longer image side, so it stays right after resizing."""
    with Image.open(path) as image:
        exif = image.getexif()
        details = exif.get_ifd(34665)
        size = sorted(image.size, reverse=True)
        turned = exif.get(274, 1) in (5, 6, 7, 8)
        landscape = (image.width >= image.height) != turned

    def number(value) -> float | None:
        try:
            value = float(value)
        except (TypeError, ValueError, ZeroDivisionError):
            return None
        return value if np.isfinite(value) and value > 0 else None

    maker, model = (str(exif.get(tag) or "").replace("\x00", "").strip() for tag in (271, 272))
    focal_mm, focal_35mm = number(details.get(37386)), number(details.get(41989))
    if not model or not (focal_mm or focal_35mm):
        return None
    ratio = None
    if focal_35mm:
        # "35 mm equivalent" compares image diagonals; a 35 mm frame is 36 x 24 mm.
        ratio = focal_35mm / math.hypot(36, 24) * math.hypot(*size) / size[0]
    elif number(details.get(41486)) and number(details.get(40962)) and details.get(41488, 2) in (2, 3):
        # Pixels per inch or centimetre on the sensor itself, for the size the camera recorded.
        sensor_width_mm = number(details.get(40962)) / number(details.get(41486)) * (25.4 if details.get(41488, 2) == 2 else 10.0)
        ratio = focal_mm / sensor_width_mm
    if ratio is not None and not 0.2 < ratio < 20:
        ratio = None
    return {"name": f"{maker} {model}".strip(), "focal_length_mm": focal_mm, "focal_length_35mm": focal_35mm,
            "original_size": size, "landscape": landscape, "focal_ratio": ratio}


def group_by_lens(photos: list[tuple[str, dict[str, Any] | None]]) -> list[dict[str, Any]]:
    """Photos taken with the same camera at the same focal length and size, so they can share one lens model."""
    groups: dict[tuple, dict[str, Any]] = {}
    for name, lens in photos:
        if lens is None:
            continue
        key = (lens["name"], lens["focal_length_mm"], lens["focal_length_35mm"], *lens["original_size"], lens["landscape"])
        groups.setdefault(key, {**lens, "images": []})["images"].append(name)
    return [group for group in groups.values() if len(group["images"]) > 1]


def _phash(path: Path) -> np.ndarray:
    image = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
    if image is None:
        raise ValueError(f"Cannot decode image: {path.name}")
    resized = cv2.resize(image, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    dct = cv2.dct(resized)[:8, :8]
    threshold = np.median(dct[1:, 1:])
    return (dct > threshold).reshape(-1)


def _load_camera_calibration(raw_root: Path) -> dict[str, Any] | None:
    candidates = list(raw_root.rglob("camera_calibration.json")) if raw_root.is_dir() else []
    if not candidates:
        return None
    if len(candidates) > 1:
        raise ValueError("More than one camera_calibration.json was supplied")
    calibration = json.loads(candidates[0].read_text(encoding="utf-8"))
    required = {"camera_model", "image_width", "image_height", "params"}
    if not required.issubset(calibration):
        raise ValueError("camera_calibration.json needs camera_model, image_width, image_height, and params")
    if int(calibration["image_width"]) <= 0 or int(calibration["image_height"]) <= 0:
        raise ValueError("Camera calibration image dimensions must be positive")
    if not calibration["params"] or not np.isfinite(np.asarray(calibration["params"], dtype=float)).all():
        raise ValueError("Camera calibration params must be finite numeric values")
    allowed = {"SIMPLE_PINHOLE": 3, "PINHOLE": 4, "SIMPLE_RADIAL": 4,
               "RADIAL": 5, "OPENCV": 8, "OPENCV_FISHEYE": 8, "FULL_OPENCV": 12}
    model = str(calibration["camera_model"]).upper()
    if model not in allowed or len(calibration["params"]) != allowed[model]:
        raise ValueError(f"Unsupported camera model or parameter count: {model}")
    return {"camera_model": model, "image_width": int(calibration["image_width"]),
            "image_height": int(calibration["image_height"]),
            "params": [float(value) for value in calibration["params"]],
            "source_file": str(candidates[0].relative_to(raw_root))}


def _validate_annotations(raw_root: Path) -> dict[str, Any]:
    candidates = [p for p in raw_root.rglob("*.json") if p.name.lower() in
                  {"annotations.json", "instances_train.json", "instances_val.json", "labels.json", "coco.json"}]
    recognized = []
    issues = []
    images_count = annotations_count = 0
    for path in candidates:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            issues.append({"file": str(path.relative_to(raw_root)), "error": f"Invalid JSON: {error}"})
            continue
        if not isinstance(data, dict) or not isinstance(data.get("images"), list) or not isinstance(data.get("annotations"), list):
            continue
        recognized.append(path)
        images = {item.get("id"): item for item in data["images"] if isinstance(item, dict) and "id" in item}
        images_count += len(images); annotations_count += len(data["annotations"])
        if len(images) != len(data["images"]): issues.append({"file": path.name, "error": "Image IDs are missing or duplicated"})
        for annotation in data["annotations"]:
            if not isinstance(annotation, dict):
                issues.append({"file": path.name, "error": "Annotation entry is not an object"}); continue
            if annotation.get("image_id") not in images:
                issues.append({"file": path.name, "annotation_id": annotation.get("id"), "error": "Unknown image_id"}); continue
            bbox = annotation.get("bbox")
            image = images[annotation["image_id"]]
            if bbox is not None:
                if not isinstance(bbox, list) or len(bbox) != 4 or not np.isfinite(np.asarray(bbox, dtype=float)).all():
                    issues.append({"file": path.name, "annotation_id": annotation.get("id"), "error": "bbox must be finite [x,y,width,height]"})
                else:
                    x, y, width, height = [float(v) for v in bbox]
                    if width <= 0 or height <= 0 or x < 0 or y < 0 or x + width > float(image.get("width", 0)) + 1 or y + height > float(image.get("height", 0)) + 1:
                        issues.append({"file": path.name, "annotation_id": annotation.get("id"), "error": "bbox is outside its image or has non-positive size"})
            elif "segmentation" not in annotation:
                issues.append({"file": path.name, "annotation_id": annotation.get("id"), "error": "Neither bbox nor segmentation was supplied"})
    if not recognized and not issues:
        return {"status": "not_applicable", "reason": "No supported COCO-style annotation JSON was supplied"}
    return {"status": "valid" if not issues else "invalid", "annotation_files": [str(p.relative_to(raw_root)) for p in recognized],
            "image_count": images_count, "annotation_count": annotations_count, "issue_count": len(issues), "issues": issues}


def _inspect_image(path: Path, config: PipelineConfig) -> dict[str, Any]:
    try:
        with Image.open(path) as image:
            image.verify()
        metadata = _metadata(path)
        gray = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
        if gray is None or gray.size == 0:
            raise ValueError("OpenCV could not decode image")
        quality = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        return {"path": path.name, "sha256": sha256_file(path), "valid": True,
                "blur_score_laplacian_variance": quality,
                "blur_warning": quality < config.blur_threshold,
                "low_resolution_warning": metadata["width"] < config.min_width or metadata["height"] < config.min_height,
                "metadata": metadata}
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError) as error:
        return {"path": path.name, "valid": False, "error": str(error)}


def prepare_input(source: Path, run_root: Path, config: PipelineConfig, logger) -> dict[str, Any]:
    source = source.expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"Input does not exist: {source}")
    input_root = run_root / "input"
    processed_root = run_root / "preprocessing" / "images"
    input_root.mkdir(parents=True, exist_ok=True)
    processed_root.mkdir(parents=True, exist_ok=True)

    if source.is_dir():
        raw_root = input_root / "source"
        if source != raw_root.resolve():
            if raw_root.exists(): shutil.rmtree(raw_root)
            shutil.copytree(source, raw_root)
        candidates = [p for p in raw_root.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES]
        videos = [p for p in raw_root.rglob("*") if p.is_file() and p.suffix.lower() in VIDEO_SUFFIXES]
        archives: list[Path] = []
    elif source.suffix.lower() == ".zip":
        archive_copy = input_root / source.name
        if source != archive_copy.resolve(): shutil.copy2(source, archive_copy)
        raw_root = input_root / "extracted"
        if raw_root.exists(): shutil.rmtree(raw_root)
        raw_root.mkdir()
        _safe_extract(archive_copy, raw_root)
        candidates = [p for p in raw_root.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES]
        videos = [p for p in raw_root.rglob("*") if p.is_file() and p.suffix.lower() in VIDEO_SUFFIXES]
        archives = [archive_copy]
    elif source.suffix.lower() in IMAGE_SUFFIXES:
        raw_root = input_root / "source"
        raw_root.mkdir(exist_ok=True)
        copied = raw_root / source.name
        if source != copied.resolve():
            for stale in raw_root.iterdir():
                if stale.is_file(): stale.unlink()
            shutil.copy2(source, copied)
        candidates, videos, archives = [copied], [], []
    elif source.suffix.lower() in VIDEO_SUFFIXES:
        raw_root = input_root / "source"
        raw_root.mkdir(exist_ok=True)
        copied = raw_root / source.name
        if source != copied.resolve():
            for stale in raw_root.iterdir():
                if stale.is_file(): stale.unlink()
            shutil.copy2(source, copied)
        candidates, videos, archives = [], [copied], []
    else:
        raise ValueError("Input must be an image directory, ZIP, JPG/PNG/TIFF image, MP4, or MOV")

    video_reports = []
    for video in videos:
        frames, info = _extract_video(video, run_root / "frames" / video.stem, config, logger)
        candidates.extend(frames)
        video_reports.append({"file": video.name, **info, "extracted_frames": len(frames)})

    if not candidates:
        heic = any(p.suffix.lower() in {".heic", ".heif"} for p in raw_root.rglob("*"))
        raise ValueError("The upload contains no JPG, PNG or TIFF photos."
                         + (" It has HEIC photos, which are not supported yet; export them as JPG first." if heic else ""))
    candidates = sorted(set(candidates), key=lambda p: str(p).lower())
    records = [_inspect_image(path, config) for path in candidates]
    exact_seen: dict[str, str] = {}
    hashes: list[tuple[str, np.ndarray]] = []
    near_pairs: list[dict[str, Any]] = []
    accepted: list[Path] = []
    lenses: list[tuple[str, dict[str, Any] | None]] = []
    for path, record in zip(candidates, records):
        if not record["valid"]:
            continue
        digest = record["sha256"]
        if digest in exact_seen:
            record["exact_duplicate_of"] = exact_seen[digest]
            continue
        exact_seen[digest] = path.name
        phash = _phash(path)
        matches = [(old_name, int(np.count_nonzero(phash != old_hash))) for old_name, old_hash in hashes]
        close = [(name, distance) for name, distance in matches if distance <= config.near_duplicate_hamming_distance]
        if close:
            near_pairs.extend({"path": path.name, "similar_to": name, "hamming_distance": distance} for name, distance in close)
            record["near_duplicate_warning"] = True
            record["excluded_as_near_duplicate"] = True
            continue
        hashes.append((path.name, phash))
        destination = processed_root / f"{len(accepted):06d}{path.suffix.lower()}"
        with Image.open(path) as image:
            image = ImageOps.exif_transpose(image).convert("RGB")
            image.thumbnail((config.max_image_dimension, config.max_image_dimension), Image.Resampling.LANCZOS)
            if destination.suffix in {".jpg", ".jpeg"}:
                image.save(destination, quality=95)
            else:
                image.save(destination)
        record["processed_path"] = str(destination.relative_to(run_root))
        accepted.append(destination)
        # The resized copy has no camera details, so they are passed on separately.
        lenses.append((destination.name, _lens(path)))

    camera_calibration = _load_camera_calibration(raw_root)
    annotation_report = _validate_annotations(raw_root)
    source_files = list(archives)
    if raw_root.is_dir(): source_files.extend(path for path in raw_root.rglob("*") if path.is_file())
    source_records = []
    for path in sorted(set(source_files)):
        try:
            relative = str(path.relative_to(input_root)) if input_root in path.parents else path.name
            source_records.append({"path": relative, "sha256": sha256_file(path)})
        except OSError:
            continue
    dataset_hash = hashlib.sha256(json.dumps(source_records, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    lens_groups = group_by_lens(lenses)
    report = {"dataset_id": dataset_hash, "source": str(source), "source_type": "video" if videos else ("zip" if archives else "images"),
              "images_examined": len(records), "images_usable": len(accepted),
              "invalid_images": [r for r in records if not r["valid"]],
              "exact_duplicate_count": sum(bool(r.get("exact_duplicate_of")) for r in records),
              "near_duplicate_pairs": near_pairs,
              "blur_warning_count": sum(bool(r.get("blur_warning")) for r in records if r["valid"]),
              "low_resolution_warning_count": sum(bool(r.get("low_resolution_warning")) for r in records if r["valid"]),
              "videos": video_reports, "image_records": records,
              "camera_models": sorted({str(r["metadata"]["camera_model"]) for r in records if r.get("valid") and r["metadata"].get("camera_model")}),
              "gps_images": sum(bool(r.get("metadata", {}).get("gps")) for r in records if r.get("valid")),
              "camera_calibration": camera_calibration,
              "lens_groups": [{**{key: value for key, value in group.items() if key != "images"},
                               "image_count": len(group["images"])} for group in lens_groups],
              "annotation_validation": annotation_report}
    write_json(run_root / "reports" / "input_report.json", report)
    logger.info("Input validation: %s unique images from %s candidates", len(accepted), len(records))
    if len(accepted) < 3:
        unreadable = len(report["invalid_images"])
        repeats = report["exact_duplicate_count"] + sum(bool(r.get("excluded_as_near_duplicate")) for r in records)
        raise ValueError(f"At least 3 different photos are needed, but only {len(accepted)} of {len(records)} could be used "
                         f"({unreadable} unreadable, {repeats} nearly identical to another photo). "
                         "Take 20 or more overlapping photos while moving around the object.")
    if annotation_report["status"] == "invalid":
        raise ValueError(f"Supplied annotations failed validation: {annotation_report['issue_count']} issue(s)")
    return {"image_dir": processed_root, "image_paths": accepted, "camera_calibration": camera_calibration,
            "lens_groups": lens_groups, "report": report}
