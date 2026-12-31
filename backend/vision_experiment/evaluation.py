from __future__ import annotations

import hashlib

import numpy as np


def deterministic_split(ids: list[str], count: int, seed: int) -> list[str]:
    return sorted(ids, key=lambda name: hashlib.sha256(f"{seed}:{name}".encode()).hexdigest())[:count]


def boxes_from_mask(mask: np.ndarray) -> list[list[int]]:
    import cv2
    mask_u8 = mask.astype(np.uint8) * 255
    count, _, stats, _ = cv2.connectedComponentsWithStats(mask_u8, 8)
    boxes = []
    for index in range(1, count):
        x, y, width, height, area = [int(value) for value in stats[index]]
        if area >= 8: boxes.append([x, y, x + width, y + height])
    return boxes


def iou_box(first: list[int], second: list[int]) -> float:
    x1, y1 = max(first[0], second[0]), max(first[1], second[1])
    x2, y2 = min(first[2], second[2]), min(first[3], second[3])
    intersection = max(0, x2-x1) * max(0, y2-y1)
    area_a = max(0, first[2]-first[0]) * max(0, first[3]-first[1])
    area_b = max(0, second[2]-second[0]) * max(0, second[3]-second[1])
    return intersection / max(1, area_a + area_b - intersection)


def average_precision(scores_and_hits: list[tuple[float, int]], positives: int) -> float:
    if positives == 0: return 0.0
    ordered = sorted(scores_and_hits, key=lambda item: item[0], reverse=True)
    tp = np.cumsum([hit for _, hit in ordered], dtype=float)
    fp = np.cumsum([1 - hit for _, hit in ordered], dtype=float)
    recall = tp / positives
    precision = tp / np.maximum(tp + fp, 1e-12)
    values = []
    for target_recall in np.linspace(0.0, 1.0, 101):
        eligible = precision[recall >= target_recall]
        values.append(float(eligible.max()) if len(eligible) else 0.0)
    return float(np.mean(values))
