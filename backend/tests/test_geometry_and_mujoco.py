from __future__ import annotations

import numpy as np
import pytest

import open3d as o3d

from backend.real2sim.config import PipelineConfig
from backend.real2sim.collision import generate_collision_meshes
from backend.real2sim import reconstruction
from backend.real2sim.geometry import (_orient_ground_normal, _rotation_from_vectors, extend_subject_region, find_ground_plane,
                                       find_subject_region, normalize_geometry, process_point_cloud, robust_scene_radius, solid_parts)
from backend.real2sim.mujoco_stage import build_mjcf, simulate_validation


def test_known_distance_scale_is_metric_and_transform_is_finite():
    points = np.array([[0., 0., 0.], [2., 0., 0.], [0., 1., 1.], [2., 1., 1.]])
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    mesh = o3d.geometry.TriangleMesh.create_box(width=2, height=1, depth=1)
    config = PipelineConfig(align_ground_plane=False, known_distance_m=4.0,
                            scale_reference_points=[[0,0,0],[2,0,0]])
    matrix, report = normalize_geometry(cloud, mesh, config)
    bounds = cloud.get_axis_aligned_bounding_box()
    assert report["calibrated"] is True
    assert report["unit"] == "m"
    assert report["scale_factor"] == 2.0
    assert np.isfinite(matrix).all()
    assert np.isclose(bounds.get_extent()[0], 4.0)


def test_unscaled_reconstruction_is_explicitly_normalized():
    points = np.array([[0.,0.,0.], [2.,0.,0.], [0.,1.,1.], [2.,1.,1.]])
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    mesh = o3d.geometry.TriangleMesh.create_box(width=2, height=1, depth=1)
    _, report = normalize_geometry(cloud, mesh, PipelineConfig(align_ground_plane=False))
    assert report["calibrated"] is False
    assert report["unit"] == "normalized_unit"
    assert "not a metric measurement" in report["warning"]


def test_ground_alignment_rotation_is_stable_for_near_opposite_vectors():
    source = np.array([1e-8, 0.0, -1.0])
    destination = np.array([0.0, 0.0, 1.0])
    rotation = _rotation_from_vectors(source, destination)
    aligned = rotation @ (source / np.linalg.norm(source))
    assert np.isfinite(rotation).all()
    assert np.allclose(aligned, destination, atol=1e-7)


def test_generated_mjcf_loads_and_dynamic_probe_contacts(tmp_path):
    visual = o3d.geometry.TriangleMesh.create_box(width=1, height=1, depth=0.2)
    visual.translate([-0.5, -0.5, 0.0])
    visual_path = tmp_path / "visual.obj"
    collision_path = tmp_path / "collision.obj"
    assert o3d.io.write_triangle_mesh(str(visual_path), visual)
    assert o3d.io.write_triangle_mesh(str(collision_path), visual)
    env, validation = build_mjcf(tmp_path / "job", visual_path, [collision_path],
                                 (np.array([-0.5,-0.5,0.0]), np.array([0.5,0.5,0.2])), 0.002)
    result = simulate_validation(validation, tmp_path / "job" / "reports" / "sim.json", 500, __import__("logging").getLogger("test"))
    assert env.is_file()
    assert result["status"] == "passed"
    assert result["steps_completed"] == 500
    assert result["state_finite"]
    assert result["probe_contact_steps"] > 0
    assert result["max_probe_contact_force_n"] > 0


def test_coacd_generates_separate_convex_collision_assets(tmp_path):
    mesh = o3d.geometry.TriangleMesh.create_box(width=1.0, height=0.5, depth=0.3)
    paths, report = generate_collision_meshes(mesh, tmp_path / "collision", __import__("logging").getLogger("test"))
    assert paths
    assert all(path.is_file() and path.stat().st_size > 0 for path in paths)
    assert report["all_components_convex_hulls"] is True
    assert report["method"] in {"CoACD convex decomposition", "Open3D convex hull fallback"}


def _look_at_pose(centre, target, up):
    forward = np.asarray(target, float) - centre
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, up)
    right /= np.linalg.norm(right)
    rotation = np.array([right, np.cross(forward, right), forward])
    pose = np.eye(4)
    pose[:3, :3], pose[:3, 3] = rotation, -rotation @ centre
    return pose


def _scene(world_rotation, with_ground=True):
    """Ground at z=0 with a box on it, seen by a ring of upright cameras above it."""
    rng = np.random.default_rng(7)
    box = rng.uniform([-0.3, -0.2, 0.05], [0.3, 0.2, 0.6], (300, 3))
    ground = np.column_stack([rng.uniform(-1, 1, (900, 2)), np.zeros(900)])
    points = np.vstack([ground, box]) if with_ground else rng.normal(size=(600, 3))
    poses = []
    for angle in np.linspace(0, 2 * np.pi, 12, endpoint=False):
        centre = np.array([2 * np.cos(angle), 2 * np.sin(angle), 1.0])
        pose = _look_at_pose(centre, [0, 0, 0.2], [0, 0, 1])
        pose[:3, :3] = pose[:3, :3] @ world_rotation.T
        poses.append({"camera_from_world_4x4": pose.tolist()})
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points @ world_rotation.T))
    mesh = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(points @ world_rotation.T),
                                     o3d.utility.Vector3iVector([[0, 1, 2]]))
    return cloud, mesh, poses


@pytest.mark.parametrize("tilt_degrees", [0, 30, 90, 150, 180])
def test_ground_alignment_puts_scene_upright_for_any_sfm_frame(tilt_degrees):
    angle = np.deg2rad(tilt_degrees)
    world = np.array([[1, 0, 0], [0, np.cos(angle), -np.sin(angle)], [0, np.sin(angle), np.cos(angle)]])
    cloud, mesh, poses = _scene(world)
    transform, report = normalize_geometry(cloud, mesh, PipelineConfig(), poses)
    linear = transform[:3, :3] / report["scale_factor"]
    assert np.isclose(np.linalg.det(linear), 1.0)
    assert np.allclose(linear @ world @ [0, 0, 1], [0, 0, 1], atol=0.02)
    if tilt_degrees == 0:
        assert np.allclose(linear, np.eye(3), atol=0.02)
    ground_z = np.asarray(cloud.points)[:900, 2]
    for pose in poses:
        matrix = np.asarray(pose["camera_from_world_4x4"])
        centre = -matrix[:3, :3].T @ matrix[:3, 3]
        assert (transform @ np.append(centre, 1.0))[2] > ground_z.max()
    assert np.allclose(np.asarray(cloud.points), np.asarray(mesh.vertices))
    assert report["up_direction"]["warning"] is None


def test_ground_normal_choice_does_not_depend_on_ransac_sign():
    centres = np.array([[0, 0, 1.0], [1, 0, 1.0]])
    ups = np.array([[0, 0.5, 0.8], [0, -0.5, 0.8]])
    for sign in (1.0, -1.0):
        normal, evidence = _orient_ground_normal(np.array([0, 0, sign]), 0.0, centres, ups)
        assert np.allclose(normal, [0, 0, 1])
        assert evidence["warning"] is None


def test_ground_normal_evidence_edge_cases():
    normal = np.array([0.0, 0.0, 1.0])
    above, level_ups = np.array([[0, 0, 1.0], [1, 0, 1.0]]), np.array([[0, 1.0, 0], [0, 1.0, 0]])
    chosen, evidence = _orient_ground_normal(-normal, 0.0, above, level_ups)
    assert np.allclose(chosen, normal) and evidence["method"] == "camera_side_of_plane"
    chosen, evidence = _orient_ground_normal(normal, 0.0, -above, np.array([[0, 0, 1.0]] * 2))
    assert np.allclose(chosen, normal) and "disagree" in evidence["warning"]
    chosen, evidence = _orient_ground_normal(normal, 0.0, np.empty((0, 3)), np.empty((0, 3)))
    assert np.allclose(chosen, normal) and "weak" in evidence["warning"]


def test_scene_without_plane_is_levelled_from_camera_up():
    world = np.array([[1.0, 0, 0], [0, 0, -1.0], [0, 1.0, 0]])
    cloud, mesh, poses = _scene(world, with_ground=False)
    transform, report = normalize_geometry(cloud, mesh, PipelineConfig(), poses)
    linear = transform[:3, :3] / report["scale_factor"]
    assert np.isclose(np.linalg.det(linear), 1.0)
    assert np.allclose(linear @ world @ [0, 0, 1], [0, 0, 1], atol=1e-6)
    assert report["up_direction"]["method"] == "mean_camera_up_without_plane"


def _ring_poses(arc_degrees, count=12, distance=4.0, outward=False):
    poses = []
    for angle in np.deg2rad(np.linspace(0, arc_degrees, count)):
        centre = np.array([distance * np.cos(angle), distance * np.sin(angle), 1.0])
        target = centre * [2, 2, 1] if outward else [0, 0, 0.3]
        poses.append({"camera_from_world_4x4": _look_at_pose(centre, target, [0, 0, 1]).tolist()})
    return poses


def test_subject_region_covers_object_and_excludes_background_and_cameras():
    rng = np.random.default_rng(3)
    subject = rng.uniform(-0.8, 0.8, (500, 3)) + [0, 0, 0.3]
    background = rng.uniform(-1, 1, (500, 3)) * 5 + [60, 0, 0]
    shift = np.array([12.0, -7.0, 3.0])
    poses = _ring_poses(150)
    for pose in poses:
        matrix = np.asarray(pose["camera_from_world_4x4"])
        matrix[:3, 3] -= matrix[:3, :3] @ shift
        pose["camera_from_world_4x4"] = matrix.tolist()
    region = find_subject_region(np.vstack([subject, background]) + shift, poses)
    assert region["found"], region
    assert np.allclose(region["centre"], shift + [0, 0, 0.3], atol=1e-6)
    distance = np.linalg.norm(np.vstack([subject, background]) + shift - region["centre"], axis=1)
    assert (distance[:500] < region["radius"]).all() and (distance[500:] > region["radius"]).all()
    assert region["radius"] < 4.0


@pytest.mark.parametrize("poses, reason", [
    (_ring_poses(150, outward=True), "common point"),
    (_ring_poses(20), "move around"),
    (_ring_poses(150, count=4), "fewer than 6"),
    ([{"camera_from_world_4x4": _look_at_pose(np.array([0, y, 1.0]), [0, y + 1, 1.0], [0, 0, 1]).tolist()}
      for y in np.linspace(0, 5, 10)], "parallel"),
])
def test_weak_subject_evidence_keeps_the_whole_scene(poses, reason):
    points = np.random.default_rng(1).normal(size=(2000, 3))
    region = find_subject_region(points, poses)
    assert region["found"] is False
    assert reason in region["reason"]


def _fake_openmvs(tmp_path, script):
    for name in ("InterfaceCOLMAP", "DensifyPointCloud"):
        path = tmp_path / name
        path.write_text(f"#!/bin/sh\n{script}\n")
        path.chmod(0o755)
    return PipelineConfig(openmvs_bin_dir=str(tmp_path), dense_min_available_memory_gb=0.0)


def test_dense_failure_becomes_a_warning_and_not_an_error(tmp_path):
    from types import SimpleNamespace
    config = _fake_openmvs(tmp_path, "echo broken >&2; exit 3")
    model_path = tmp_path / "model"
    model_path.mkdir()
    for name in ("cameras.bin", "images.bin", "points3D.bin"): (model_path / name).write_bytes(b"")
    model = SimpleNamespace(cameras={1: SimpleNamespace(model=SimpleNamespace(name="PINHOLE"))})
    result, warning = reconstruction._openmvs_or_warning(model, model_path, tmp_path, tmp_path / "dense", config,
                                                         __import__("logging").getLogger("test"))
    assert result is None
    assert "sparse point cloud instead" in warning and "exit code 3" in warning


def test_dense_is_skipped_with_a_warning_when_memory_is_short(tmp_path):
    config = _fake_openmvs(tmp_path, "exit 0")
    config.dense_min_available_memory_gb = 1e6
    result, warning = reconstruction._openmvs_or_warning(None, tmp_path, tmp_path, tmp_path / "dense", config,
                                                         __import__("logging").getLogger("test"))
    assert result is None and "memory" in warning
    assert not (tmp_path / "dense").exists()


def test_dense_undistorts_ordinary_photos_and_returns_the_dense_points(tmp_path, monkeypatch):
    """Phone photos have lens distortion, which OpenMVS cannot read, so they must be undistorted first."""
    import sys
    from types import SimpleNamespace
    source = tmp_path / "source.ply"
    source.write_text("ply\nformat ascii 1.0\nelement vertex 5\nproperty float x\nproperty float y\nproperty float z\n"
                      "end_header\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n1 1 1\n")
    config = _fake_openmvs(tmp_path, f'[ "$(basename $0)" = DensifyPointCloud ] && cp "{source}" "{tmp_path}/dense/scene_dense.ply"; exit 0')
    calls = []
    # A stand-in module: the real one cannot share a process with the torch-based vision tests.
    monkeypatch.setitem(sys.modules, "pycolmap", SimpleNamespace(
        UndistortCameraOptions=lambda: SimpleNamespace(max_image_size=-1),
        undistort_images=lambda *paths, undistort_options: calls.append(undistort_options.max_image_size)))
    model = SimpleNamespace(cameras={1: SimpleNamespace(model=SimpleNamespace(name="SIMPLE_RADIAL"))}, images={1: None})
    result, warning = reconstruction._openmvs_or_warning(model, tmp_path, tmp_path, tmp_path / "dense", config,
                                                         __import__("logging").getLogger("test"))
    assert warning is None and len(result[1]) == 5
    assert calls == [config.texture_image_size]


def test_point_cap_holds_on_large_clouds_without_hanging(tmp_path):
    import logging
    points = np.random.default_rng(5).uniform(-5, 5, (400_000, 3))
    config = PipelineConfig(voxel_size=0.01, max_points=20_000)
    cloud, report = process_point_cloud(points, np.empty((0, 3)), tmp_path, config, logging.getLogger("test"),
                                        np.zeros((1, 3)))
    assert 5_000 < len(cloud.points) <= 20_000


def test_scene_scale_ignores_stray_points():
    points = np.random.default_rng(6).uniform(-1, 1, (5000, 3))
    strayed = np.vstack([points, [[900.0, 0, 0], [0, -900.0, 0]]])
    assert robust_scene_radius(strayed) == pytest.approx(robust_scene_radius(points), rel=0.02)


def _looking_at(positions, target, sideways=False):
    """Poses for cameras at positions aimed at target, held upright or turned on their side."""
    poses = []
    for position in np.asarray(positions, dtype=float):
        forward = target - position
        forward /= np.linalg.norm(forward)
        right = np.cross(forward, [0, 0, 1.0])
        right /= np.linalg.norm(right)
        down = np.cross(forward, right)
        rotation = np.array([down, -right, forward]) if sideways else np.array([right, down, forward])
        pose = np.eye(4)
        pose[:3, :3], pose[:3, 3] = rotation, -rotation @ position
        poses.append({"camera_from_world_4x4": pose.tolist()})
    return poses


def _screen_on_table(rng):
    """A dense upright panel (the biggest plane) with a thin base in front of it, on a sparser table."""
    screen = np.column_stack((rng.uniform(-1, 1, 6000), rng.normal(0, 0.002, 6000), rng.uniform(0.05, 1.3, 6000)))
    base = np.column_stack((rng.uniform(-1, 1, 1500), rng.uniform(-1.6, 0, 1500), rng.normal(0.12, 0.002, 1500)))
    table = np.column_stack((rng.uniform(-2.2, 2.2, 2500), rng.uniform(-2.2, 2.2, 2500), rng.normal(0, 0.002, 2500)))
    return screen, base, table


@pytest.mark.parametrize("sideways", [False, True])
def test_ground_is_not_the_biggest_plane_when_cameras_stand_on_both_sides_of_it(sideways):
    points = np.vstack(_screen_on_table(np.random.default_rng(3)))
    angles = np.linspace(0, 2 * np.pi, 24, endpoint=False)
    ring = np.column_stack((3 * np.cos(angles), 3 * np.sin(angles), np.full(24, 1.2)))
    plane, evidence = find_ground_plane(points, 0.02, _looking_at(ring, np.array([0, 0, 0.6]), sideways))
    assert plane[2] > 0.99 and abs(plane[3]) < 0.05
    assert evidence["skipped_planes"][0]["cameras_on_one_side"] < 0.9


def test_ground_is_not_a_screen_seen_only_from_the_front():
    points = np.vstack(_screen_on_table(np.random.default_rng(4)))
    x = np.linspace(-1, 1, 7)
    front = np.column_stack((x, np.full(7, -1.6), np.full(7, 2.6)))
    plane, _ = find_ground_plane(points, 0.02, _looking_at(front, np.array([0, 0, 0.5])))
    assert plane[2] > 0.99


def test_subject_region_grows_to_the_whole_object_but_not_past_the_cameras():
    screen, base, table = _screen_on_table(np.random.default_rng(5))
    region = {"found": True, "centre": [0.0, 0.0, 0.7], "radius": 1.35}
    grown = extend_subject_region(dict(region), np.vstack((screen, base, table)), np.array([0, 0, 1.0, 0]))
    corners = np.array([[-1, -1.6, 0.12], [1, -1.6, 0.12]])
    assert (np.linalg.norm(corners - region["centre"], axis=1) < grown["radius"]).all()
    assert grown["radius"] < 1.35 / 0.6
    close_ups = {"found": True, "centre": [0.0, 0.0, 0.7], "radius": 0.9, "typical_camera_distance": 2.4}
    grown = extend_subject_region(close_ups, np.vstack((screen, base, table)), np.array([0, 0, 1.0, 0]))
    assert (np.linalg.norm(corners - region["centre"], axis=1) < grown["radius"]).all()
    small = screen[(np.abs(screen[:, 0]) < 0.3) & (screen[:, 2] < 0.9)]
    assert extend_subject_region(dict(region), np.vstack((small, table)), np.array([0, 0, 1.0, 0]))["radius"] == 1.35


def test_thin_sheet_keeps_the_colour_and_direction_of_each_side(tmp_path):
    """A lid seen from both sides: nearest-camera guesses would flip parts of it."""
    rng = np.random.default_rng(6)
    flat = np.column_stack((rng.uniform(-1, 1, 8000), rng.normal(0, 0.001, 8000), rng.uniform(0, 1, 8000)))
    front = np.arange(8000) < 4000
    flat[:, 1] += np.where(front, -0.01, 0.01)
    normals = np.where(front[:, None], [0, -1.0, 0], [0, 1.0, 0])
    colors = np.where(front[:, None], [1.0, 0, 0], [0, 0, 1.0])
    config = PipelineConfig(voxel_size=0.04)
    cloud, _ = process_point_cloud(flat, colors, tmp_path, config, __import__("logging").getLogger("test"),
                                   np.array([[0, 5.0, 0.5], [0, -9.0, 0.5]]), normals)
    red = np.asarray(cloud.colors)[:, 0] > 0.5
    assert red.any() and (~red).any()
    assert np.isin(np.asarray(cloud.colors), [0.0, 1.0]).all()
    assert (np.asarray(cloud.normals)[red, 1] < 0).all() and (np.asarray(cloud.normals)[~red, 1] > 0).all()


def test_photo_texture_shows_the_right_part_of_the_right_photo(tmp_path):
    """Two photos of a wall from opposite sides: each side gets its own photo, at the right place."""
    import cv2
    from backend.real2sim import texture
    side = np.linspace(-1, 1, 24)
    x, z = np.meshgrid(side, side)
    corners = np.arange(24 * 24).reshape(24, 24)
    a, b, c, d = (corners[:-1, :-1].ravel(), corners[:-1, 1:].ravel(), corners[1:, :-1].ravel(), corners[1:, 1:].ravel())
    triangles = np.vstack((np.column_stack((a, b, c)), np.column_stack((b, d, c))))  # facing -y
    near, far = (np.column_stack((x.ravel(), np.full(x.size, y), z.ravel())) for y in (-0.05, 0.05))
    mesh = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(np.vstack((near, far))),
                                     o3d.utility.Vector3iVector(np.vstack((triangles, triangles[:, ::-1] + 576))))
    mesh.paint_uniform_color([0.5, 0.5, 0.5])
    o3d.io.write_triangle_mesh(str(tmp_path / "raw_mesh.ply"), mesh)
    views = []
    for name, y, left, right in (("front", -4.0, (60, 60, 200), (200, 60, 60)), ("back", 4.0, (60, 200, 60), (60, 230, 60))):
        photo = np.empty((400, 400, 3), np.uint8)
        photo[:, :200], photo[:, 200:] = left, right
        cv2.imwrite(str(tmp_path / f"{name}.png"), photo)
        views.append({"path": tmp_path / f"{name}.png", "pose": _look_at_pose(np.array([0, y, 0.0]), [0, 0, 0], [0, 0, 1])[:3],
                      "intrinsics": np.array([[600.0, 0, 200], [0, 600.0, 200], [0, 0, 1]])})
    report = texture.texture_mesh(views, tmp_path / "raw_mesh.ply", tmp_path / "mesh", PipelineConfig(), __import__("logging").getLogger("test"))
    assert report["surface_covered_by_photos"] == 1.0 and report["photos_used"] == 2
    data = (tmp_path / "mesh" / "textured_mesh.ply").read_bytes()
    start = data.index(b"end_header\n") + 11
    total = int(data[:start].split(b"element vertex ")[1].split()[0])
    table = np.frombuffer(data, "<f4", total * 5, start).reshape(-1, 5)
    image = cv2.imread(str(tmp_path / "mesh" / "texture.jpg"))
    shown = image[((1 - table[:, 4]) * image.shape[0]).astype(int), (table[:, 3] * image.shape[1]).astype(int)].argmax(axis=1)
    front, clear = table[:, 1] < 0, np.abs(table[:, 0]) > 0.1
    assert (shown[front & clear & (table[:, 0] < 0)] == 2).all()  # red on the left of the front photo
    assert (shown[front & clear & (table[:, 0] > 0)] == 0).all()  # blue on its right
    assert (shown[~front & clear] == 1).all()


def test_surface_seen_only_from_behind_is_found():
    """A wall photographed from its front, with a wrong flap before it that faces the wall."""
    from backend.real2sim import texture
    corners = np.arange(400).reshape(20, 20)
    a, b, c, d = (corners[:-1, :-1].ravel(), corners[:-1, 1:].ravel(), corners[1:, :-1].ravel(), corners[1:, 1:].ravel())
    triangles = np.vstack((np.column_stack((a, b, c)), np.column_stack((b, d, c))))  # facing -y
    x, z = np.meshgrid(np.linspace(-1, 1, 20), np.linspace(-1, 1, 20))
    wall = np.column_stack((x.ravel(), np.zeros(400), z.ravel()))
    flap = wall * 0.2 + [0.3, -0.3, 0.3]
    views = [{"pose": _look_at_pose(np.array([place, -4.0, 0.0]), [0, 0, 0], [0, 0, 1])[:3],
              "intrinsics": np.array([[600.0, 0, 200], [0, 600.0, 200], [0, 0, 1]])} for place in (-1.5, -0.5, 0.5, 1.5)]
    faces = np.vstack((triangles, triangles[:, ::-1] + 400))
    wrong = texture._seen_only_from_behind(np.vstack((wall, flap)), faces, views, texture._averager(faces))
    assert wrong[len(triangles):].all() and not wrong[:len(triangles)].any()


def test_texturing_refuses_surface_the_photos_do_not_show(tmp_path):
    from backend.real2sim import texture
    mesh = o3d.geometry.TriangleMesh.create_sphere(1.0)
    mesh.paint_uniform_color([0.5, 0.5, 0.5])
    o3d.io.write_triangle_mesh(str(tmp_path / "raw_mesh.ply"), mesh)
    views = [{"path": tmp_path / "missing.png", "pose": np.eye(4)[:3], "intrinsics": np.eye(3)}]
    with pytest.raises(RuntimeError, match="cover only"):
        texture.texture_mesh(views, tmp_path / "raw_mesh.ply", tmp_path / "mesh", PipelineConfig(), __import__("logging").getLogger("test"))


def test_stray_points_are_removed_and_separate_objects_are_kept():
    rng = np.random.default_rng(8)
    sheet = np.column_stack((rng.uniform(-1, 1, (40_000, 2)), np.zeros(40_000)))
    second = np.column_stack((rng.uniform(3, 3.5, (2_500, 1)), rng.uniform(0, 0.5, (2_500, 1)), np.zeros(2_500)))
    stray = rng.uniform([-1, -1, 0.3], [1, 1, 1.0], (400, 3))
    clump = rng.normal([0, 0, 6.0], 0.01, (200, 3))
    keep = solid_parts(np.vstack((sheet, second, stray, clump)), 0.02)
    assert keep[:40_000].mean() > 0.95 and keep[40_000:42_500].mean() > 0.9
    assert not keep[42_500:].any()
