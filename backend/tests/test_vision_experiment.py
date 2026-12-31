from PIL import Image

from backend.vision_experiment.evaluation import average_precision, boxes_from_mask, deterministic_split
from backend.vision_experiment.experiment import validate_selected_dataset

import numpy as np


def test_reproducible_vision_split():
    ids = [f"pet_{index}" for index in range(20)]
    assert deterministic_split(ids, 8, 1729) == deterministic_split(ids, 8, 1729)
    assert deterministic_split(ids, 8, 1729) != deterministic_split(ids, 8, 1730)


def test_mask_to_detection_and_ap_metrics():
    mask = np.zeros((32, 32), dtype=bool)
    mask[4:15, 5:18] = True
    boxes = boxes_from_mask(mask)
    assert boxes == [[5, 4, 18, 15]]
    assert average_precision([(0.9, 1), (0.4, 0)], positives=1) > 0.99


def test_oxford_subset_validation_checks_paired_image_and_trimap(tmp_path):
    (tmp_path / "images").mkdir()
    (tmp_path / "annotations" / "trimaps").mkdir(parents=True)
    Image.new("RGB", (12, 10), (30, 80, 120)).save(tmp_path / "images" / "pet_a.jpg")
    mask = np.ones((10, 12), dtype=np.uint8)
    mask[:, 4:8] = 2
    mask[2:8, 5:7] = 3
    Image.fromarray(mask).save(tmp_path / "annotations" / "trimaps" / "pet_a.png")
    valid = validate_selected_dataset(tmp_path, ["pet_a"], [])
    assert valid["status"] == "valid"
    assert valid["trimap_label_values"] == [1, 2, 3]

    Image.fromarray(np.full((10, 12), 2, dtype=np.uint8)).save(tmp_path / "annotations" / "trimaps" / "pet_a.png")
    warned = validate_selected_dataset(tmp_path, ["pet_a"], [])
    assert warned["status"] == "valid"
    assert warned["warning_count"] == 1

    Image.fromarray(np.ones((9, 12), dtype=np.uint8)).save(tmp_path / "annotations" / "trimaps" / "pet_a.png")
    invalid = validate_selected_dataset(tmp_path, ["pet_a"], [])
    assert invalid["status"] == "invalid"
    assert any("does not match image size" in item["error"] for item in invalid["issues"])
