from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import tarfile
import time
import subprocess
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from torch.utils.data import DataLoader, Dataset

from .evaluation import average_precision, boxes_from_mask, deterministic_split, iou_box


DATASET_URL = "https://www.robots.ox.ac.uk/~vgg/data/pets/"
ARCHIVES = {"images.tar.gz": "https://www.robots.ox.ac.uk/~vgg/data/pets/data/images.tar.gz",
            "annotations.tar.gz": "https://www.robots.ox.ac.uk/~vgg/data/pets/data/annotations.tar.gz"}


class Block(nn.Module):
    def __init__(self, in_channels: int, out_channels: int):
        super().__init__()
        self.layers = nn.Sequential(nn.Conv2d(in_channels, out_channels, 3, padding=1, bias=False),
                                    nn.BatchNorm2d(out_channels), nn.ReLU(inplace=True),
                                    nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
                                    nn.BatchNorm2d(out_channels), nn.ReLU(inplace=True))

    def forward(self, value): return self.layers(value)


class TinyUNet(nn.Module):
    """Small binary semantic model; connected mask components define detections."""
    model_version = "TinyUNet-1.0"

    def __init__(self):
        super().__init__()
        self.enc1, self.enc2, self.enc3 = Block(3, 16), Block(16, 32), Block(32, 64)
        self.bottleneck = Block(64, 96)
        self.dec3, self.dec2, self.dec1 = Block(160, 64), Block(96, 32), Block(48, 16)
        self.head = nn.Conv2d(16, 1, 1)

    def forward(self, value):
        e1 = self.enc1(value)
        e2 = self.enc2(F.max_pool2d(e1, 2))
        e3 = self.enc3(F.max_pool2d(e2, 2))
        b = self.bottleneck(F.max_pool2d(e3, 2))
        d3 = self.dec3(torch.cat([F.interpolate(b, size=e3.shape[-2:], mode="bilinear", align_corners=False), e3], 1))
        d2 = self.dec2(torch.cat([F.interpolate(d3, size=e2.shape[-2:], mode="bilinear", align_corners=False), e2], 1))
        d1 = self.dec1(torch.cat([F.interpolate(d2, size=e1.shape[-2:], mode="bilinear", align_corners=False), e1], 1))
        return self.head(d1)


class OxfordPet(Dataset):
    def __init__(self, root: Path, ids: list[str], image_size: int):
        self.root, self.ids, self.image_size = root, ids, image_size

    def __len__(self): return len(self.ids)

    def __getitem__(self, index):
        name = self.ids[index]
        image = Image.open(self.root / "images" / f"{name}.jpg").convert("RGB").resize(
            (self.image_size, self.image_size), Image.Resampling.BILINEAR)
        trimap = Image.open(self.root / "annotations" / "trimaps" / f"{name}.png").resize(
            (self.image_size, self.image_size), Image.Resampling.NEAREST)
        rgb = np.asarray(image, dtype=np.float32) / 255.0
        mask = (np.asarray(trimap) == 1).astype(np.float32)
        rgb = (rgb - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
        return torch.from_numpy(rgb.transpose(2, 0, 1).copy()), torch.from_numpy(mask[None].copy())


def _safe_extract(archive: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    with tarfile.open(archive, "r:gz") as tar:
        for item in tar.getmembers():
            target = (destination / item.name).resolve()
            if target != root and root not in target.parents:
                raise ValueError(f"Unsafe dataset archive path: {item.name}")
        tar.extractall(destination, filter="data")


def prepare_dataset(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    dataset = root / "oxford-iiit-pet"
    if (dataset / "images").is_dir() and (dataset / "annotations" / "trimaps").is_dir(): return dataset
    staging = root / "downloads"
    staging.mkdir(exist_ok=True)
    for filename, url in ARCHIVES.items():
        archive = staging / filename
        if not archive.is_file():
            partial = archive.with_name(archive.name + ".part")
            try:
                subprocess.run(["curl", "-fLsS", "--retry", "3", url, "-o", str(partial)], check=True)
                partial.replace(archive)
            except Exception:
                partial.unlink(missing_ok=True)
                raise
        _safe_extract(archive, dataset)
    return dataset


def _ids_from_split(dataset: Path, split_file: str) -> list[str]:
    path = dataset / "annotations" / split_file
    if not path.is_file(): raise FileNotFoundError(f"Oxford Pet split file is missing: {path}")
    ids = [line.split()[0] for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if len(ids) != len(set(ids)): raise ValueError(f"Duplicate image IDs in official split file: {split_file}")
    return ids


def validate_selected_dataset(dataset: Path, train_ids: list[str], eval_ids: list[str]) -> dict[str, Any]:
    overlap = sorted(set(train_ids) & set(eval_ids))
    issues: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    formats: Counter[str] = Counter()
    widths: list[int] = []
    heights: list[int] = []
    label_values: set[int] = set()
    hashes: dict[str, list[str]] = defaultdict(list)
    content_records: list[str] = []
    for split_name, split_ids in (("train", train_ids), ("evaluation", eval_ids)):
        for name in split_ids:
            image_path = dataset / "images" / f"{name}.jpg"
            mask_path = dataset / "annotations" / "trimaps" / f"{name}.png"
            try:
                with Image.open(image_path) as image:
                    image_format, image_size = image.format, image.size
                    image.verify()
                with Image.open(image_path) as image:
                    image.load()
                if image_format != "JPEG":
                    issues.append({"image_id": name, "error": f"Expected JPEG image, found {image_format}"})
                if min(image_size) <= 0:
                    issues.append({"image_id": name, "error": "Image dimensions must be positive"})
                formats[str(image_format)] += 1
                widths.append(int(image_size[0])); heights.append(int(image_size[1]))
                image_hash = hashlib.sha256(image_path.read_bytes()).hexdigest()
                hashes[image_hash].append(name)
            except Exception as error:
                issues.append({"image_id": name, "error": f"Image integrity check failed: {error}"})
                continue
            try:
                with Image.open(mask_path) as trimap:
                    mask_format, mask_size = trimap.format, trimap.size
                    mask_bands = len(trimap.getbands())
                    trimap.load()
                    labels = set(int(value) for value in np.unique(np.asarray(trimap)))
                if mask_format != "PNG":
                    issues.append({"image_id": name, "error": f"Expected PNG trimap, found {mask_format}"})
                if mask_bands != 1:
                    issues.append({"image_id": name, "error": f"Trimap must be single-channel, found {mask_bands} channels"})
                if mask_size != image_size:
                    issues.append({"image_id": name, "error": f"Trimap size {mask_size} does not match image size {image_size}"})
                if not labels or not labels.issubset({1, 2, 3}):
                    issues.append({"image_id": name, "error": f"Trimap labels must be a non-empty subset of {{1, 2, 3}}, found {sorted(labels)}"})
                if 1 not in labels:
                    warnings.append({"image_id": name, "warning": "Trimap has no foreground label 1; retained as supplied"})
                label_values.update(labels)
                mask_hash = hashlib.sha256(mask_path.read_bytes()).hexdigest()
                content_records.append(f"{split_name}\0{name}\0{image_hash}\0{mask_hash}\n")
            except Exception as error:
                issues.append({"image_id": name, "error": f"Trimap integrity check failed: {error}"})
    duplicate_groups = [sorted(names) for names in hashes.values() if len(names) > 1]
    if overlap:
        issues.append({"image_id": ",".join(overlap), "error": "Training and evaluation splits overlap"})
    dataset_id = hashlib.sha256("".join(content_records).encode("utf-8")).hexdigest() if not issues else None
    return {"status": "valid" if not issues else "invalid", "dataset_id": dataset_id,
            "images_checked": len(train_ids) + len(eval_ids),
            "train_count": len(train_ids), "evaluation_count": len(eval_ids), "split_overlap_count": len(overlap),
            "image_formats": dict(formats),
            "image_width_range": [min(widths), max(widths)] if widths else None,
            "image_height_range": [min(heights), max(heights)] if heights else None,
            "trimap_label_values": sorted(label_values), "exact_duplicate_groups": duplicate_groups,
            "issue_count": len(issues), "issues": issues, "warning_count": len(warnings), "warnings": warnings}


def _device(requested: str) -> torch.device:
    if requested == "auto":
        if torch.backends.mps.is_available(): return torch.device("mps")
        if torch.cuda.is_available(): return torch.device("cuda")
        return torch.device("cpu")
    device = torch.device(requested)
    if device.type == "mps" and not torch.backends.mps.is_available(): raise RuntimeError("MPS was requested but is unavailable")
    if device.type == "cuda" and not torch.cuda.is_available(): raise RuntimeError("CUDA was requested but is unavailable")
    return device


def evaluate(model: nn.Module, dataset: Dataset, device: torch.device, batch_size: int,
             thresholds: list[float] | None = None) -> dict[str, Any]:
    import cv2
    thresholds = thresholds or [0.5 + 0.05 * index for index in range(10)]
    model.eval()
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=False, num_workers=0)
    segment_iou, segment_dice = [], []
    predictions: list[tuple[float, list[int] | None, list[int]]] = []
    detection_excluded_empty_ground_truth = 0
    inference_times: list[float] = []
    with torch.no_grad():
        for images, gt_masks in loader:
            images, gt_masks = images.to(device), gt_masks.to(device)
            if device.type == "mps": torch.mps.synchronize()
            start = time.perf_counter()
            logits = model(images)
            if device.type == "mps": torch.mps.synchronize()
            duration = (time.perf_counter() - start) / len(images)
            inference_times.extend([duration] * len(images))
            predicted = torch.sigmoid(logits).cpu().numpy()[:, 0] >= 0.5
            truths = gt_masks.cpu().numpy()[:, 0] >= 0.5
            for mask_pred, mask_true in zip(predicted, truths):
                intersection = int(np.logical_and(mask_pred, mask_true).sum())
                union = int(np.logical_or(mask_pred, mask_true).sum())
                segment_iou.append(intersection / union if union else 1.0)
                segment_dice.append(2 * intersection / max(1, int(mask_pred.sum()) + int(mask_true.sum())))
                pred_boxes, gt_boxes = boxes_from_mask(mask_pred), boxes_from_mask(mask_true)
                if not gt_boxes:
                    detection_excluded_empty_ground_truth += 1
                    continue
                pred_box = max(pred_boxes, key=lambda box: (box[2]-box[0])*(box[3]-box[1])) if pred_boxes else None
                gt_box = max(gt_boxes, key=lambda box: (box[2]-box[0])*(box[3]-box[1]))
                predictions.append((float(mask_pred.mean()), pred_box, gt_box))
    map_values, precision_values, recall_values = [], [], []
    for threshold in thresholds:
        hits = [(score, int(box is not None and iou_box(box, gt) >= threshold)) for score, box, gt in predictions]
        true_positives = sum(hit for _, hit in hits)
        false_positives = sum(1-hit for _, hit in hits)
        map_values.append(average_precision(hits, len(predictions)))
        precision_values.append(true_positives / max(1, true_positives + false_positives))
        recall_values.append(true_positives / max(1, len(predictions)))
    return {"object_detection": {"precision_at_iou_0_50": precision_values[0], "recall_at_iou_0_50": recall_values[0],
                                 "mAP_50_95": float(np.mean(map_values)), "mAP_50": map_values[0],
                                 "iou_thresholds": thresholds, "evaluation_images": len(predictions),
                                 "excluded_empty_ground_truth": detection_excluded_empty_ground_truth},
            "segmentation": {"mean_iou": float(np.mean(segment_iou)), "mean_dice": float(np.mean(segment_dice)),
                             "images": len(segment_iou)},
            "inference": {"mean_latency_ms_per_image": float(np.mean(inference_times)*1000),
                          "median_latency_ms_per_image": float(np.median(inference_times)*1000),
                          "device": str(device)}}


def run_experiment(dataset_root: Path, output_dir: Path, config_path: Path,
                   device_name: str = "auto") -> dict[str, Any]:
    experiment_started = time.perf_counter()
    config = json.loads(config_path.read_text(encoding="utf-8"))
    dataset_root, output_dir = dataset_root.resolve(), output_dir.resolve()
    dataset = prepare_dataset(dataset_root)
    train_ids = deterministic_split(_ids_from_split(dataset, "trainval.txt"), int(config["max_train_images"]), int(config["seed"]))
    eval_ids = deterministic_split(_ids_from_split(dataset, "test.txt"), int(config["max_eval_images"]), int(config["seed"]))
    if not train_ids or not eval_ids: raise RuntimeError("The selected Oxford Pet split is empty")
    output_dir.mkdir(parents=True, exist_ok=True)
    dataset_validation = validate_selected_dataset(dataset, train_ids, eval_ids)
    (output_dir / "dataset_validation_report.json").write_text(json.dumps(dataset_validation, indent=2) + "\n", encoding="utf-8")
    if dataset_validation["status"] != "valid":
        raise RuntimeError(f"Oxford Pet subset validation failed with {dataset_validation['issue_count']} issue(s)")
    random.seed(config["seed"]); np.random.seed(config["seed"]); torch.manual_seed(config["seed"])
    torch.set_num_threads(max(1, min(6, os.cpu_count() or 1)))
    device = _device(device_name)
    train_data = OxfordPet(dataset, train_ids, int(config["image_size"]))
    eval_data = OxfordPet(dataset, eval_ids, int(config["image_size"]))
    loader = DataLoader(train_data, batch_size=int(config["batch_size"]), shuffle=True, num_workers=0,
                        generator=torch.Generator().manual_seed(int(config["seed"])))
    model = TinyUNet().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=float(config["learning_rate"]))
    history = []
    started = time.perf_counter()
    process = __import__("psutil").Process()
    rss_peak = process.memory_info().rss
    for epoch in range(int(config["epochs"])):
        model.train(); losses = []
        for images, targets in loader:
            images, targets = images.to(device), targets.to(device)
            optimizer.zero_grad(set_to_none=True)
            logits = model(images)
            loss = F.binary_cross_entropy_with_logits(logits, targets)
            loss.backward(); optimizer.step()
            losses.append(float(loss.detach().cpu()))
            rss_peak = max(rss_peak, process.memory_info().rss)
        history.append({"epoch": epoch + 1, "mean_bce_loss": float(np.mean(losses)), "batches": len(losses)})
    training_seconds = time.perf_counter() - started
    metrics = evaluate(model, eval_data, device, int(config["batch_size"]))
    checkpoint = output_dir / "tiny_unet_oxford_pet.pt"
    checkpoint_payload = {"model_version": TinyUNet.model_version, "state_dict": model.cpu().state_dict(),
                          "config": config, "train_ids": train_ids, "eval_ids": eval_ids,
                          "dataset_license": "CC BY-SA 4.0", "seed": int(config["seed"]),
                          "torch_version": torch.__version__}
    torch.save(checkpoint_payload, checkpoint)
    checkpoint_digest = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
    report = {"status": "completed", "task": "binary pet mask segmentation with mask-derived object detection",
              "dataset": "Oxford-IIIT Pet", "dataset_id": dataset_validation["dataset_id"],
              "dataset_url": DATASET_URL, "dataset_license": "CC BY-SA 4.0",
              "dataset_citation": "Parkhi et al., Cats and Dogs, CVPR 2012", "train_count": len(train_ids),
              "configuration": config,
              "configuration_sha256": hashlib.sha256(json.dumps(config, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
              "dataset_validation": dataset_validation,
              "evaluation_count": len(eval_ids), "split_seed": int(config["seed"]),
              "train_image_ids": train_ids, "evaluation_image_ids": eval_ids,
              "model_version": TinyUNet.model_version, "parameters": sum(parameter.numel() for parameter in model.parameters()),
              "device": str(device), "training_history": history, "training_seconds": training_seconds,
              "total_duration_seconds": time.perf_counter() - experiment_started,
              "resource": {"rss_peak_during_training_mb": rss_peak / 1024**2,
                           "rss_after_training_mb": process.memory_info().rss / 1024**2,
                           "mps_allocated_mb": torch.mps.current_allocated_memory() / 1024**2 if device.type == "mps" else None,
                           "mps_driver_allocated_mb": torch.mps.driver_allocated_memory() / 1024**2 if device.type == "mps" else None},
              "software_versions": {"python": __import__("platform").python_version(),
                                    "torch": torch.__version__, "numpy": np.__version__,
                                    "opencv": __import__("cv2").__version__,
                                    "pillow": Image.__version__},
              "metrics": metrics, "checkpoint": checkpoint.name, "checkpoint_sha256": checkpoint_digest,
              "limitations": [f"The run uses a deterministic subset ({len(train_ids)} training, {len(eval_ids)} evaluation) and {config['epochs']} epochs; metrics are a bounded experiment, not a production benchmark.",
                              "One semantic foreground mask is converted into one bounding box per image; touching pets would not be separated into instances.",
                              "Oxford Pet trimap boundary pixels are excluded from foreground and treated as background."]}
    (output_dir / "experiment_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    metric_lines = [f"- {name}: {value}" for section in ("object_detection", "segmentation", "inference")
                    for name, value in metrics[section].items() if isinstance(value, (float, int))]
    summary = ["# Oxford-IIIT Pet bounded experiment", "", "Status: **completed**",
               f"Model: `{TinyUNet.model_version}` ({report['parameters']:,} parameters)",
               f"Split: {len(train_ids)} train / {len(eval_ids)} evaluation images; seed {config['seed']}",
               f"Training device: `{device}`; training time {training_seconds:.2f} s", "",
               "## Metrics", *metric_lines, "", "## Dataset validation",
               f"Validated {dataset_validation['images_checked']} images and trimaps; {dataset_validation['issue_count']} issues and {dataset_validation['warning_count']} annotation warnings.",
               *(f"- {warning['image_id']}: {warning['warning']}" for warning in dataset_validation["warnings"]),
               "", "## Limitations", *(f"- {limitation}" for limitation in report["limitations"])]
    (output_dir / "experiment_summary.md").write_text("\n".join(summary) + "\n", encoding="utf-8")
    return report


def inference(checkpoint_path: Path, image_path: Path, device_name: str = "auto") -> dict[str, Any]:
    import cv2
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
    config = checkpoint["config"]
    device = _device(device_name)
    size = int(config["image_size"])
    image = Image.open(image_path).convert("RGB")
    width, height = image.size
    resized = image.resize((size, size), Image.Resampling.BILINEAR)
    rgb = np.asarray(resized, dtype=np.float32) / 255.0
    rgb = (rgb-np.array([0.485,0.456,0.406],dtype=np.float32))/np.array([0.229,0.224,0.225],dtype=np.float32)
    tensor = torch.from_numpy(rgb.transpose(2,0,1).copy())[None].to(device)
    model = TinyUNet().to(device); model.load_state_dict(checkpoint["state_dict"]); model.eval()
    with torch.no_grad():
        logits = model(tensor)
        probabilities = torch.sigmoid(logits)[0,0].cpu().numpy()
    mask = cv2.resize((probabilities >= 0.5).astype(np.uint8), (width,height), interpolation=cv2.INTER_NEAREST)
    boxes = boxes_from_mask(mask.astype(bool))
    box = max(boxes, key=lambda b:(b[2]-b[0])*(b[3]-b[1])) if boxes else None
    return {"model_version": checkpoint["model_version"], "score": float(probabilities[probabilities >= 0.5].mean()) if mask.any() else 0.0,
            "box_xyxy_pixels": box, "mask_shape": [height,width], "mask_binary": mask.tolist(), "device": str(device)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    train = sub.add_parser("train-evaluate")
    train.add_argument("--dataset-root", type=Path, default=Path("data/experiments/datasets"))
    train.add_argument("--output-dir", type=Path, default=Path("data/experiments/oxford-pet"))
    train.add_argument("--config", type=Path, default=Path(__file__).with_name("config.json"))
    train.add_argument("--device", default="auto")
    predict = sub.add_parser("infer")
    predict.add_argument("--checkpoint", type=Path, required=True)
    predict.add_argument("--image", type=Path, required=True)
    predict.add_argument("--device", default="auto")
    args = parser.parse_args()
    if args.command == "train-evaluate":
        print(json.dumps(run_experiment(args.dataset_root, args.output_dir, args.config, args.device), indent=2))
    else:
        print(json.dumps(inference(args.checkpoint, args.image, args.device), indent=2))


if __name__ == "__main__": main()
