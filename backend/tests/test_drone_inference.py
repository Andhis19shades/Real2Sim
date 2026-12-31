from __future__ import annotations

import numpy as np
import pytest

from backend.vision_experiment.drone_inference import decode_detections, letterbox_bgr


def test_letterbox_preserves_aspect_ratio_and_produces_model_tensor() -> None:
    image = np.zeros((100, 200, 3), dtype=np.uint8)

    blob, scale, details = letterbox_bgr(image, size=384)

    assert blob.shape == (1, 3, 384, 384)
    assert blob.dtype == np.float32
    assert 0.0 <= float(blob.min()) <= float(blob.max()) <= 1.0
    assert scale == pytest.approx(1.92)
    assert details["resized_width"] == 384
    assert details["resized_height"] == 192
    assert details["pad_bottom"] == 192


def test_decode_applies_confidence_and_class_aware_nms_and_clips_boxes() -> None:
    output = np.zeros((1, 14, 3), dtype=np.float32)
    output[0, :4, 0] = [20, 20, 80, 80]
    output[0, 4 + 3, 0] = 0.90  # car
    output[0, :4, 1] = [22, 22, 78, 78]
    output[0, 4 + 3, 1] = 0.80  # overlapping car, suppressed
    output[0, :4, 2] = [-20, 10, 40, 90]
    output[0, 4, 2] = 0.70  # pedestrian, different class, retained

    detections = decode_detections(output, image_width=100, image_height=100, scale=1.0)

    assert len(detections) == 2
    assert detections[0]["class_name"] == "car"
    assert detections[0]["confidence"] == pytest.approx(0.90)
    assert detections[1]["class_name"] == "pedestrian"
    assert detections[1]["bbox_xyxy_pixels"] == [0.0, 10.0, 40.0, 90.0]


def test_decode_rejects_non_finite_outputs() -> None:
    output = np.zeros((1, 14, 1), dtype=np.float32)
    output[0, 4, 0] = np.nan

    with pytest.raises(ValueError, match="non-finite"):
        decode_detections(output, image_width=100, image_height=100, scale=1.0)
