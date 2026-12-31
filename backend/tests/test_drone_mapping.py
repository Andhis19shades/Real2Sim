"""Shared lens for photos from one camera, and vehicle marking on a run's own photos."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image
from PIL.TiffImagePlugin import IFDRational

from backend.real2sim.ingestion import _lens, group_by_lens
from backend.vision_experiment import vehicle_photos

REPO = Path(__file__).resolve().parents[2]


def _photo(path, seed, model="FC300S", focal=3.61, focal_35mm=20, details=None, size=(400, 300)):
    noise = np.random.default_rng(seed).integers(0, 255, (size[1] // 10, size[0] // 10, 3), dtype=np.uint8)
    exif = Image.Exif()
    if model:
        exif[271], exif[272] = "DJI", model + "\x00\x00"
        values = exif.get_ifd(34665)
        values[37386] = IFDRational(int(focal * 100), 100)
        if focal_35mm: values[41989] = focal_35mm
        values.update(details or {})
    Image.fromarray(noise).resize(size, Image.Resampling.BICUBIC).save(path, quality=95, exif=exif)
    return path


def test_lens_is_read_from_the_photo_and_survives_resizing(tmp_path):
    lens = _lens(_photo(tmp_path / "a.jpg", 1))
    assert lens["name"] == "DJI FC300S"
    # 20 mm on a 43.27 mm diagonal, for a 4:3 photo: 0.5778 of the long side.
    assert lens["focal_ratio"] == pytest.approx(20 / 43.2666 * 1.25, rel=1e-4)
    # Without a 35 mm value, the sensor resolution gives the same kind of ratio (Canon S110: 5.2 mm on 7.44 mm).
    sensor = _lens(_photo(tmp_path / "b.jpg", 2, "S110", 5.2, None, {40962: 4000, 41486: 13651.877, 41488: 2}))
    assert sensor["focal_ratio"] == pytest.approx(0.6987, rel=1e-3)
    assert _lens(_photo(tmp_path / "c.jpg", 3, model=None)) is None


def test_only_photos_from_the_same_camera_and_zoom_share_a_lens(tmp_path):
    photos = [("0.jpg", _lens(_photo(tmp_path / "0.jpg", 0))), ("1.jpg", _lens(_photo(tmp_path / "1.jpg", 1))),
              ("2.jpg", _lens(_photo(tmp_path / "2.jpg", 2, focal=9.0, focal_35mm=50))),
              ("3.jpg", _lens(_photo(tmp_path / "3.jpg", 3, size=(300, 400)))),
              ("4.jpg", _lens(_photo(tmp_path / "4.jpg", 4, model=None)))]
    assert [group["images"] for group in group_by_lens(photos)] == [["0.jpg", "1.jpg"]]


SHARED_LENS_CHECK = """
import sys
from pathlib import Path
import pycolmap
from backend.real2sim.common import make_logger
from backend.real2sim.config import PipelineConfig
from backend.real2sim.ingestion import prepare_input
from backend.real2sim.reconstruction import run_sfm
root = Path(sys.argv[1])
logger = make_logger(root / "log.jsonl")
ready = prepare_input(root / "photos", root / "run", PipelineConfig(), logger)
assert ready["report"]["lens_groups"][0]["image_count"] == 3
try:
    run_sfm(ready["image_dir"], root / "sfm", PipelineConfig(dense_reconstruction=False), logger, None, ready["lens_groups"])
except RuntimeError as error:  # the photos are unrelated noise
    assert "could not be matched" in str(error)
database = pycolmap.Database.open(str(root / "sfm" / "database.db"))
images = sorted(database.read_all_images(), key=lambda image: image.name)
assert [image.name for image in images] == ["000000.jpg", "000001.jpg", "000002.jpg", "000003.jpg"]
assert len({image.camera_id for image in images[:3]}) == 1
assert images[3].camera_id != images[0].camera_id
camera = database.read_camera(images[0].camera_id)
assert camera.has_prior_focal_length and abs(camera.params[0] - 0.57781 * 400) < 0.3
"""


def test_reconstruction_uses_one_camera_for_a_shared_lens(tmp_path):
    source = tmp_path / "photos"
    source.mkdir()
    for number in range(3): _photo(source / f"{number}.jpg", number)
    _photo(source / "3.jpg", 3, model=None)
    # In its own process: PyCOLMAP and PyTorch, which another test loads, abort Python on macOS when loaded together.
    result = subprocess.run([sys.executable, "-c", SHARED_LENS_CHECK, str(tmp_path)], cwd=REPO, capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stderr[-3000:]


def test_tiles_cover_the_whole_photo():
    assert vehicle_photos.tile_origins(800, 1000, 0.25) == [0]
    starts = vehicle_photos.tile_origins(4000, 1000, 0.25)
    assert starts[0] == 0 and starts[-1] == 3000
    assert max(b - a for a, b in zip(starts, starts[1:])) <= 750


def test_one_box_per_vehicle_across_tiles_and_similar_classes():
    def box(name, confidence, *corners): return {"class_name": name, "confidence": confidence, "bbox_xyxy_pixels": list(corners)}
    kept = vehicle_photos.merge_vehicles([
        box("car", 0.9, 100, 100, 200, 150), box("van", 0.6, 102, 101, 203, 152),  # same vehicle, two names
        box("car", 0.7, 100, 100, 140, 150),                                        # part of it, cut by a tile edge
        box("car", 0.8, 210, 100, 310, 150)])                                       # the next car
    assert [item["confidence"] for item in kept] == [0.9, 0.8]


def test_marking_writes_only_the_vehicles_folder_and_never_replaces_it(tmp_path, monkeypatch):
    run = tmp_path / "run"
    (run / "input" / "source").mkdir(parents=True)
    (run / "reports").mkdir()
    (run / "reconstruction").mkdir()
    _photo(run / "input" / "source" / "DJI_1.JPG", 1, size=(2000, 1500))
    (run / "reports" / "input_report.json").write_text(json.dumps({"image_records": [
        {"path": "DJI_1.JPG", "processed_path": "preprocessing/images/000000.jpg"}, {"path": "copy.jpg"}]}))
    (run / "reconstruction" / "reconstruction_report.json").write_text(json.dumps({"registered_images": ["000000.jpg"]}))
    model = tmp_path / "model.onnx"
    model.write_bytes(b"model")
    before = {path: path.read_bytes() for path in run.rglob("*") if path.is_file()}

    class Net:
        def setInput(self, blob): pass
        def setPreferableBackend(self, value): pass
        def setPreferableTarget(self, value): pass
        def forward(self):
            output = np.zeros((1, 14, 2), dtype=np.float32)
            output[0, :4, 0], output[0, 4 + 3, 0] = [100, 100, 140, 120], 0.9  # car
            output[0, :4, 1], output[0, 4 + 0, 1] = [200, 200, 210, 220], 0.9  # pedestrian, not a vehicle
            return output

    monkeypatch.setattr(vehicle_photos.cv2.dnn, "readNetFromONNX", lambda path: Net())
    result = vehicle_photos.mark_run(run, model)
    photo = result["photos"][0]
    assert result["model"]["pre_trained"] and not result["model"]["trained_here"]
    assert result["photo_count"] == 1 and photo["placed_in_3d"]
    assert {item["class_name"] for item in photo["vehicles"]} == {"car"}
    assert cv2.imread(str(run / photo["marked_image"])).shape[1] == 1600
    assert (run / photo["small_image"]).is_file()
    assert {path: path.read_bytes() for path in before} == before
    assert not (run / ".vehicles-partial").exists()
    with pytest.raises(FileExistsError):
        vehicle_photos.mark_run(run, model)
