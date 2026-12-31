from __future__ import annotations

import cv2
import shutil
import json
import zipfile
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from backend.real2sim.common import make_logger
from backend.real2sim.config import PipelineConfig
from backend.real2sim.ingestion import _safe_extract, prepare_input


def test_pipeline_configuration_rejects_unsupported_schema():
    with pytest.raises(ValueError, match="Unsupported pipeline config schema_version"):
        PipelineConfig.from_dict({"schema_version": 2})


def test_pipeline_configuration_bounds_dense_mesh_sampling():
    config = PipelineConfig.from_dict({"dense_reconstruction": True, "mesh_max_points": 12000,
                                       "dense_max_resolution": 640})
    assert config.dense_reconstruction is True
    assert config.mesh_max_points == 12000
    with pytest.raises(ValueError, match="mesh_max_points"):
        PipelineConfig.from_dict({"mesh_max_points": 19})


def _write_scene_images(root: Path) -> None:
    root.mkdir(parents=True)
    for index in range(4):
        image = Image.new("RGB", (640, 480), (index * 27, 80, 160))
        draw = ImageDraw.Draw(image)
        for x in range(20, 600, 42):
            draw.rectangle((x, 30 + index * 7, x + 18, 450 - index * 3), outline=(255-index*20, 240, 30), width=3)
        draw.ellipse((80 + 30 * index, 90, 210 + 30 * index, 220), fill=(20, 230-index*20, 60))
        image.save(root / f"view_{index}.png")


def test_prepare_input_reports_integrity_metadata_quality_and_stable_id(tmp_path):
    source = tmp_path / "scene"
    _write_scene_images(source)
    (source / "broken.jpg").write_bytes(b"not a jpg")
    run = tmp_path / "run"
    report = prepare_input(source, run, PipelineConfig(), make_logger(run / "logs" / "test.jsonl"))["report"]
    assert report["images_examined"] == 5
    assert report["images_usable"] == 4
    assert len(report["invalid_images"]) == 1
    assert report["dataset_id"]
    assert len(list((run / "preprocessing" / "images").iterdir())) == 4


def test_zip_path_traversal_is_rejected(tmp_path):
    archive = tmp_path / "unsafe.zip"
    with zipfile.ZipFile(archive, "w") as zipped:
        zipped.writestr("../escape.txt", "unsafe")
    with pytest.raises(ValueError, match="Unsafe ZIP path"):
        _safe_extract(archive, tmp_path / "out")


def test_bad_coco_annotation_is_not_silently_accepted(tmp_path):
    source = tmp_path / "scene"
    _write_scene_images(source)
    annotation = {"images": [{"id": 1, "width": 640, "height": 480, "file_name": "view_0.png"}],
                  "annotations": [{"id": 7, "image_id": 1, "bbox": [630, 2, 30, 30]}]}
    (source / "annotations.json").write_text(json.dumps(annotation))
    run = tmp_path / "run"
    with pytest.raises(ValueError, match="annotations failed validation"):
        prepare_input(source, run, PipelineConfig(), make_logger(run / "logs" / "test.jsonl"))
    report = json.loads((run / "reports" / "input_report.json").read_text())
    assert report["annotation_validation"]["status"] == "invalid"
    assert report["annotation_validation"]["issue_count"] == 1


@pytest.mark.parametrize("files, message", [
    ({"a.jpg": b"text", "b.jpg": b"more text", "c.jpg": b"third"}, "0 of 3 could be used \\(3 unreadable"),
    ({"notes.txt": b"text"}, "no JPG, PNG or TIFF photos"),
    ({"IMG_1.HEIC": b"x"}, "export them as JPG"),
])
def test_bad_uploads_explain_what_is_wrong(tmp_path, files, message):
    source = tmp_path / "photos"
    source.mkdir()
    for name, content in files.items(): (source / name).write_bytes(content)
    with pytest.raises(ValueError, match=message):
        prepare_input(source, tmp_path / "run", PipelineConfig(), make_logger(tmp_path / "log.jsonl"))


def test_broken_zip_is_named_in_the_message(tmp_path):
    archive = tmp_path / "holiday.zip"
    archive.write_bytes(b"not a zip")
    with pytest.raises(ValueError, match="holiday.zip is not a readable ZIP"):
        prepare_input(archive, tmp_path / "run", PipelineConfig(), make_logger(tmp_path / "log.jsonl"))


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="needs ffmpeg")
def test_video_uses_the_sharpest_frame_of_each_slot_and_covers_the_whole_clip(tmp_path):
    """Two of every three frames are blurred; none of those should be chosen, and the end of the clip must be used."""
    import logging
    import subprocess
    from backend.real2sim.ingestion import _extract_video
    video = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=12:duration=20", "-vf",
                    "gblur=sigma=12:enable='mod(n,3)',drawbox=x=0:y=0:w=80:h=80:color=white:t=fill:enable='gte(t,18)'",
                    "-pix_fmt", "yuv420p", str(video)], check=True)
    frames, info = _extract_video(video, tmp_path / "frames", PipelineConfig(max_frames=20), logging.getLogger("test"))
    assert len(frames) == 20 and info["frame_selection"]["method"].startswith("sharpest")
    images = [cv2.imread(str(path)) for path in frames]
    scores = [cv2.Laplacian(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var() for image in images]
    assert min(scores) > 0.3 * max(scores)
    assert images[-1][:60, :60].mean() > 245 > images[0][:60, :60].mean()
