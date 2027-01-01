"""Frames without camera details: one shared lens is tried when separate lenses give almost no points."""
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]

# PyCOLMAP itself is replaced by stand-ins, so this checks only when the second attempt runs and what it accepts.
CHECK = """
import logging, sys
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import pycolmap
from PIL import Image
from backend.real2sim import reconstruction
from backend.real2sim.config import PipelineConfig

mode, root = sys.argv[1], Path(sys.argv[2])
photos = root / "photos"
photos.mkdir()
for number in range(10): Image.new("RGB", (1600, 900)).save(photos / f"{number:02d}.jpg")
tried = []

def model(points, placed, focals=(1200.0,)):
    cameras = {k: SimpleNamespace(params=[focal, 800.0, 450.0, -0.1], model=SimpleNamespace(name="SIMPLE_RADIAL"), width=1600, height=900)
               for k, focal in enumerate(focals)}
    cloud = {k: SimpleNamespace(xyz=np.random.default_rng(k).normal(size=3), color=[1, 2, 3], error=0.5) for k in range(points)}
    pose = SimpleNamespace(matrix=lambda: np.eye(4)[:3])
    images = {k: SimpleNamespace(name=f"{k:02d}.jpg", camera_id=1, has_pose=True, cam_from_world=lambda: pose) for k in range(placed)}
    return SimpleNamespace(cameras=cameras, points3D=cloud, images=images, num_points3D=lambda: points,
                           num_reg_images=lambda: placed, write=lambda path: None,
                           export_PLY=lambda path: Path(path).write_text("ply"))

class Database:
    camera = SimpleNamespace(params=None, has_prior_focal_length=False)
    def num_matched_image_pairs(self): return 45
    num_verified_image_pairs = num_matches = num_inlier_matches = num_matched_image_pairs
    def read_all_cameras(self): return [self.camera]
    def update_camera(self, camera): pass
    def close(self): pass

def mapping(database, images, target, options):
    if "shared_lens" not in target:
        focals = {"warped": range(700, 2700, 200), "warped_unsolved": range(700, 2700, 200), "no_depth": [90000.0] * 10}.get(mode, range(1150, 1250, 10))
        return {0: model(30 if mode in ("recovers", "hopeless") else 5000, 10, focals)}
    assert not options.ba_refine_focal_length and not options.ba_refine_extra_params
    tried.append((Path(target).name, Database.camera.params[0]))
    if mode in ("hopeless", "no_depth", "warped_unsolved"): return {}
    return {0: model(9000 if "measured" in target else 4000, 10)} if "0.7" not in target else {0: model(20, 2)}

pycolmap.extract_features = pycolmap.match_exhaustive = lambda *a, **k: None
pycolmap.Database = SimpleNamespace(open=lambda path: Database())
pycolmap.incremental_mapping = mapping
pycolmap.bundle_adjustment = lambda *a: None
def run():
    return reconstruction.run_sfm(photos, root / "sfm", PipelineConfig(dense_reconstruction=False), logging.getLogger("test"))["report"]
if mode == "healthy":
    report = run()
    assert not tried and report["sparse_point_count"] == 5000 and not report["recovered_with_shared_lens"]
elif mode == "warped_unsolved":
    report = run()
    assert report["camera_positions_uncertain"] and report["sparse_point_count"] == 5000 and not report["recovered_with_shared_lens"]
elif mode in ("recovers", "warped"):
    report = run()
    assert [name for name, _ in tried] == ["guess_0.7", "guess_0.85", "measured_0.85"], tried
    assert tried[1][1] == 0.85 * 1600 and tried[2][1] == 1200.0
    assert report["sparse_point_count"] == 9000 and report["recovered_with_shared_lens"] and report["shared_lens_count"] == 1
    assert not report["camera_positions_uncertain"]
else:
    try: run()
    except RuntimeError as error: assert "no usable 3D model" in str(error), error
    else: raise AssertionError("a collapsed model was accepted")
    assert len(tried) == 3
"""


def _check(mode, tmp_path):
    # In its own process: PyCOLMAP and PyTorch, which another test loads, abort Python on macOS when loaded together.
    result = subprocess.run([sys.executable, "-c", CHECK, mode, str(tmp_path)], cwd=REPO, capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stderr[-3000:]


def test_a_healthy_model_is_left_alone(tmp_path): _check("healthy", tmp_path)


def test_a_collapsed_model_is_solved_again_with_one_shared_lens(tmp_path): _check("recovers", tmp_path)


def test_photos_without_depth_fail_with_a_clear_reason(tmp_path): _check("hopeless", tmp_path)


def test_a_bent_model_with_disagreeing_lenses_is_solved_again(tmp_path): _check("warped", tmp_path)


def test_a_bent_model_is_kept_with_a_warning_when_one_lens_does_not_help(tmp_path): _check("warped_unsolved", tmp_path)


def test_an_impossible_zoom_is_not_accepted_as_a_model(tmp_path): _check("no_depth", tmp_path)
