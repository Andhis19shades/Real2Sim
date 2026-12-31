from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any

import numpy as np

from .common import write_json
from .config import PipelineConfig


def _orient_normals_to_cameras(cloud, camera_centres: np.ndarray) -> None:
    """Surfaces were photographed from outside, so each normal should face its nearest camera."""
    import open3d as o3d
    points, normals = np.asarray(cloud.points), np.asarray(cloud.normals).copy()
    nearest = np.empty(len(points), dtype=int)
    for start in range(0, len(points), 50_000):
        block = points[start:start + 50_000, None] - camera_centres[None]
        nearest[start:start + 50_000] = np.einsum("nci,nci->nc", block, block).argmin(axis=1)
    away = np.einsum("ni,ni->n", camera_centres[nearest] - points, normals) < 0
    normals[away] *= -1
    cloud.normals = o3d.utility.Vector3dVector(normals)


def _match_normal_directions(cloud, reference: np.ndarray) -> None:
    """Keep each normal on the side its reference points to; reference normals come from the photos that saw the point."""
    import open3d as o3d
    normals = np.asarray(cloud.normals).copy()
    normals[np.einsum("ni,ni->n", normals, reference) < 0] *= -1
    cloud.normals = o3d.utility.Vector3dVector(normals)


def _downsample(cloud, voxel_size: float):
    """Voxel downsampling that keeps the two sides of a thin sheet apart when normals are known."""
    if not cloud.has_normals():
        return cloud.voxel_down_sample(voxel_size)
    normals = np.asarray(cloud.normals)
    axis = np.abs(normals).argmax(axis=1)
    facing = axis * 2 + (normals[np.arange(len(normals)), axis] < 0)
    parts = [cloud.select_by_index(np.flatnonzero(facing == side)).voxel_down_sample(voxel_size)
             for side in range(6) if (facing == side).any()]
    merged = parts[0]
    for part in parts[1:]:
        merged += part
    return merged


def solid_parts(points: np.ndarray, voxel_size: float) -> np.ndarray:
    """Mask of dense points on real surface: measured many times over, and part of a piece that is not tiny.

    Wrong matches are scattered and thin, and float away from everything else."""
    import open3d as o3d
    grid = np.floor((points - points.min(axis=0)) / (voxel_size * 2)).astype(np.int64)
    span = grid.max(axis=0) + 1
    _, cell, count = np.unique(grid[:, 0] + span[0] * (grid[:, 1] + span[1] * grid[:, 2]), return_inverse=True, return_counts=True)
    keep = count[cell] >= max(3.0, 0.2 * float(np.median(count)))
    if keep.sum() < 100:
        return np.ones(len(points), dtype=bool)
    # Group the remaining cells into connected pieces and drop pieces under 1% of the biggest one.
    kept_cells, member = np.unique(cell[keep], return_inverse=True)
    weight = np.bincount(member).astype(float)
    middle = np.stack([np.bincount(member, weights=points[keep, axis]) / weight for axis in range(3)], axis=1)
    pieces = np.asarray(o3d.geometry.PointCloud(o3d.utility.Vector3dVector(middle)).cluster_dbscan(eps=voxel_size * 5, min_points=1))
    sizes = np.bincount(pieces, weights=weight)
    keep[np.flatnonzero(keep)[sizes[pieces[member]] < 0.01 * sizes.max()]] = False
    return keep


def write_cloud(path: Path, points: np.ndarray, colors: np.ndarray) -> None:
    import open3d as o3d
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    if len(colors) == len(points): cloud.colors = o3d.utility.Vector3dVector(colors)
    if not o3d.io.write_point_cloud(str(path), cloud, write_ascii=False):
        raise RuntimeError(f"Open3D failed to write {path.name}")


def process_point_cloud(points: np.ndarray, colors: np.ndarray, output_dir: Path,
                        config: PipelineConfig, logger, camera_centres: np.ndarray | None = None,
                        normals: np.ndarray | None = None) -> tuple[Any, dict[str, Any]]:
    """normals: measured surface directions, one per point, facing the photos that saw the point."""
    import open3d as o3d
    if points.ndim != 2 or points.shape[1] != 3 or len(points) < 3:
        raise ValueError("Sparse cloud must contain at least three XYZ points")
    finite = np.isfinite(points).all(axis=1)
    points = points[finite]
    colors = colors[finite] if len(colors) == len(finite) else np.empty((0, 3))
    normals = normals[finite] if normals is not None and len(normals) == len(finite) else None
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    if len(colors) == len(points): cloud.colors = o3d.utility.Vector3dVector(colors)
    if normals is not None: cloud.normals = o3d.utility.Vector3dVector(normals)
    original_count = len(cloud.points)
    if config.voxel_size > 0:
        cloud = _downsample(cloud, config.voxel_size)
    outlier_removed = 0
    if len(cloud.points) >= 30:
        filtered, indices = cloud.remove_statistical_outlier(nb_neighbors=min(20, len(cloud.points)-1), std_ratio=2.0)
        outlier_removed = len(cloud.points) - len(indices)
        cloud = filtered
    # Coarser voxels, not farthest-point sampling: its cost grows as points x cap and takes hours on dense clouds.
    voxel_size = max(config.voxel_size, 1e-3 * float(np.ptp(np.asarray(cloud.points), axis=0).max()) if len(cloud.points) else 0.0)
    while len(cloud.points) > config.max_points:
        voxel_size *= 1.25
        cloud = _downsample(cloud, voxel_size)
    if len(cloud.points) < 4:
        raise RuntimeError("Point-cloud filtering left fewer than four points")
    measured = np.asarray(cloud.normals).copy() if normals is not None else None
    cloud.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=max(config.voxel_size * 4, 0.05), max_nn=30))
    if measured is not None:
        _match_normal_directions(cloud, measured)
    elif camera_centres is not None:
        _orient_normals_to_cameras(cloud, camera_centres)
    else:
        cloud.orient_normals_consistent_tangent_plane(min(30, max(4, len(cloud.points)-1)))
    output_dir.mkdir(parents=True, exist_ok=True)
    path = output_dir / "processed_cloud.ply"
    if not o3d.io.write_point_cloud(str(path), cloud, write_ascii=False):
        raise RuntimeError("Open3D failed to write processed point cloud")
    points_out = np.asarray(cloud.points)
    bounds = np.vstack((points_out.min(axis=0), points_out.max(axis=0)))
    report = {"input_point_count": int(original_count), "processed_point_count": int(len(points_out)),
              "removed_statistical_outliers": int(outlier_removed), "voxel_size": config.voxel_size,
              "bounds_min": bounds[0].tolist(), "bounds_max": bounds[1].tolist(),
              "extent": (bounds[1] - bounds[0]).tolist(), "normals_estimated": True,
              "artifact": str(path)}
    write_json(output_dir / "pointcloud_report.json", report)
    logger.info("Processed cloud: %d -> %d points", original_count, len(points_out))
    return cloud, report


def _rotation_from_vectors(source: np.ndarray, destination: np.ndarray) -> np.ndarray:
    source_norm, destination_norm = np.linalg.norm(source), np.linalg.norm(destination)
    if not np.isfinite(source_norm) or not np.isfinite(destination_norm) or min(source_norm, destination_norm) <= 1e-12:
        raise ValueError("Cannot align a degenerate ground-plane normal")
    source = source / source_norm
    destination = destination / destination_norm
    cross = np.cross(source, destination)
    dot = float(np.dot(source, destination))
    cross_norm = float(np.linalg.norm(cross))
    if cross_norm < 1e-10:
        return np.eye(3) if dot > 0 else np.diag([1.0, -1.0, -1.0])
    skew = np.array([[0, -cross[2], cross[1]], [cross[2], 0, -cross[0]], [-cross[1], cross[0], 0]], dtype=float)
    rotation = np.eye(3) + skew + skew @ skew * ((1.0 - dot) / (cross_norm * cross_norm))
    if not np.isfinite(rotation).all():
        raise ValueError("Ground-plane alignment produced a non-finite rotation")
    return rotation


def camera_centres_and_ups(camera_poses) -> tuple[np.ndarray, np.ndarray]:
    """Camera centres and image-up directions in SfM coordinates (COLMAP image Y points down)."""
    matrices = np.asarray([pose["camera_from_world_4x4"] for pose in camera_poses or []], dtype=float).reshape(-1, 4, 4)
    matrices = matrices[np.isfinite(matrices).all(axis=(1, 2))]
    rotations, translations = matrices[:, :3, :3], matrices[:, :3, 3]
    return -np.einsum("nji,nj->ni", rotations, translations), -rotations[:, 1, :]


def robust_scene_radius(points: np.ndarray) -> float:
    """Half the diagonal of the box holding the middle 98% of points, so stray points do not set the scale."""
    low, high = np.percentile(points, [1, 99], axis=0)
    return max(float(np.linalg.norm(high - low)) / 2.0, 1e-9)


def find_subject_region(points: np.ndarray, camera_poses) -> dict[str, Any]:
    """Find the object the cameras circle, as a sphere in SfM coordinates.

    Only camera geometry is used: the cameras must look at one common point from clearly
    different directions. Room sweeps and forward-moving captures fail this and stay uncropped.
    """
    region: dict[str, Any] = {"found": False, "reason": None, "centre": None, "radius": None}

    def reject(reason: str) -> dict[str, Any]:
        region["reason"] = reason
        return region

    matrices = np.asarray([pose["camera_from_world_4x4"] for pose in camera_poses or []], dtype=float).reshape(-1, 4, 4)
    matrices = matrices[np.isfinite(matrices).all(axis=(1, 2))]
    if len(matrices) < 6:
        return reject("fewer than 6 registered cameras")
    centres = -np.einsum("nji,nj->ni", matrices[:, :3, :3], matrices[:, :3, 3])
    axes = matrices[:, 2, :3]
    projectors = np.eye(3) - np.einsum("ni,nj->nij", axes, axes)
    if np.linalg.cond(projectors.sum(axis=0)) > 1e6:
        return reject("camera viewing directions are parallel")
    # Least-squares point closest to every optical axis.
    focus = np.linalg.solve(projectors.sum(axis=0), np.einsum("nij,nj->i", projectors, centres))
    to_focus = focus - centres
    distances = np.linalg.norm(to_focus, axis=1)
    if distances.min() <= 1e-9:
        return reject("a camera sits at the common viewing point")
    directions = to_focus / distances[:, None]
    aim_degrees = np.degrees(np.arccos(np.clip(np.einsum("ni,ni->n", directions, axes), -1.0, 1.0)))
    spread_degrees = float(np.degrees(np.arccos(np.clip(directions @ directions.T, -1.0, 1.0))).max())
    region.update({"camera_spread_degrees": spread_degrees, "median_aim_error_degrees": float(np.median(aim_degrees))})
    if np.mean(aim_degrees < 20.0) < 0.8:
        return reject("the cameras do not look at one common point")
    if spread_degrees < 60.0:
        return reject("the cameras do not move around the subject")
    # The subject lies inside the camera ring; use the nearer cameras so none falls inside the region.
    radius = 0.6 * float(np.percentile(distances, 10))
    inside = int((np.linalg.norm(points - focus, axis=1) < radius).sum())
    region.update({"points_inside": inside, "points_total": int(len(points))})
    if inside < 200:
        return reject("too few reconstructed points around the common viewing point")
    region.update({"found": True, "centre": focus.tolist(), "radius": radius,
                   "typical_camera_distance": float(np.percentile(distances, 25))})
    return region


def find_ground_plane(points: np.ndarray, threshold: float, camera_poses) -> tuple[np.ndarray | None, dict[str, Any]]:
    """Largest plane that can be the ground, as unit normal (pointing up) and offset.

    The biggest plane is often a screen, wall or box side. The ground has every camera above it, and
    photos are not taken with the camera's top pointing down, so planes that contradict this are skipped.
    """
    import open3d as o3d
    centres, ups = camera_centres_and_ups(camera_poses)
    remaining = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    skipped: list[dict[str, float]] = []
    for _ in range(6 if len(centres) else 1):
        if len(remaining.points) < 50:
            break
        plane, inliers = remaining.segment_plane(distance_threshold=threshold, ransac_n=3, num_iterations=1000)
        normal, offset = np.asarray(plane[:3], dtype=float), float(plane[3])
        norm = float(np.linalg.norm(normal))
        fraction = len(inliers) / len(points)
        if not np.isfinite(plane).all() or norm <= 1e-12 or fraction < (0.05 if skipped else 0.12):
            break
        normal, offset = normal / norm, offset / norm
        if len(centres):
            above = float(np.mean(centres @ normal + offset > 0))
            toward_cameras = 1.0 if above >= 0.5 else -1.0
            up_agreement = float((ups @ normal).mean()) * toward_cameras
            if max(above, 1.0 - above) < 0.9 or up_agreement < -0.2:
                skipped.append({"point_fraction": fraction, "cameras_on_one_side": max(above, 1.0 - above),
                                "camera_up_agreement": up_agreement})
                remaining = remaining.select_by_index(inliers, invert=True)
                continue
        oriented, evidence = _orient_ground_normal(normal, offset, centres, ups)
        sign = 1.0 if float(oriented @ normal) > 0 else -1.0
        return np.append(oriented, offset * sign), {**evidence, "point_fraction": fraction, "skipped_planes": skipped}
    return None, {"skipped_planes": skipped}


def extend_subject_region(region: dict[str, Any], points: np.ndarray, plane: np.ndarray | None) -> dict[str, Any]:
    """Grow the sphere so the whole object fits, not only the part the cameras aim at.

    The object is what stands on the ground and connects to the middle of the sphere."""
    if not region["found"] or plane is None:
        return region
    import open3d as o3d
    centre, start = np.asarray(region["centre"]), float(region["radius"])
    # Stay just inside most cameras. A few close-up photos must not cut the object short.
    limit = 0.95 * max(start / 0.6, float(region.get("typical_camera_distance") or 0.0))
    offsets = points - centre
    standing = (np.linalg.norm(offsets, axis=1) < limit) & (points @ plane[:3] + plane[3] > 0.03 * start)
    if standing.sum() < 100:
        return region
    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(offsets[standing])).voxel_down_sample(start / 40)
    labels, reach = np.asarray(cloud.cluster_dbscan(eps=start / 10, min_points=3)), np.linalg.norm(np.asarray(cloud.points), axis=1)
    central = [label for label in range(labels.max() + 1) if reach[labels == label].min() < start / 2]
    if central:
        largest = max(central, key=lambda label: int((labels == label).sum()))
        wanted = 1.1 * float(np.percentile(reach[labels == largest], 99.5))
        region.update({"starting_radius": start, "radius": float(np.clip(wanted, start, limit))})
    return region


def _orient_ground_normal(normal: np.ndarray, offset: float, centres: np.ndarray,
                          ups: np.ndarray) -> tuple[np.ndarray, dict[str, Any]]:
    """Choose which side of the plane is up. RANSAC normals have an arbitrary sign, and SfM axes
    follow a camera rather than gravity, so only the cameras can settle it."""
    up_agreement = float(np.einsum("ni,i->n", ups, normal).mean()) if len(ups) else 0.0
    sides = np.sign(np.einsum("ni,i->n", centres, normal) + offset)
    side_agreement = float(sides.mean()) if len(sides) else 0.0
    up_is_strong, side_is_strong = abs(up_agreement) >= 0.3, abs(side_agreement) >= 0.6
    warning = None
    if up_is_strong:
        sign, method = np.sign(up_agreement), "camera_up_vectors"
        if side_is_strong and sign != np.sign(side_agreement):
            warning = "Camera up vectors and camera positions disagree about which side of the ground plane is up."
    elif side_is_strong:
        # Expected for steep, downward-looking captures, where image-up is nearly horizontal.
        sign, method = np.sign(side_agreement), "camera_side_of_plane"
    else:
        combined = up_agreement + side_agreement
        sign, method = (np.sign(combined) or 1.0), "weak_camera_evidence"
        warning = "Camera evidence for the up direction is weak; the scene may be upside down."
    return normal * sign, {"method": method, "camera_up_agreement": up_agreement * float(sign),
                           "camera_side_agreement": side_agreement * float(sign), "warning": warning}


def normalize_geometry(cloud, mesh, config: PipelineConfig,
                       camera_poses: list[dict[str, Any]] | None = None,
                       ground_points: np.ndarray | None = None) -> tuple[np.ndarray, dict[str, Any]]:
    """ground_points: uncropped scene points for finding the ground when the cloud is a cropped subject."""
    import open3d as o3d
    points = np.asarray(cloud.points).copy()
    rotation = np.eye(3)
    plane = None
    orientation: dict[str, Any] = {"method": "not_aligned", "warning": None}
    skipped: list[dict[str, float]] = []
    centres, ups = camera_centres_and_ups(camera_poses)
    if config.align_ground_plane and len(points) >= 50:
        try:
            plane, evidence = find_ground_plane(points if ground_points is None else ground_points,
                                                max(config.voxel_size * 2.0, 0.01), camera_poses)
            skipped = evidence["skipped_planes"]
            if plane is not None:
                orientation = evidence
                rotation = _rotation_from_vectors(plane[:3], np.array([0.0, 0.0, 1.0]))
        except RuntimeError:
            plane = None
    if config.align_ground_plane and plane is None and len(ups):
        # No dominant plane: level the scene with the average camera up when the cameras agree.
        mean_up = ups.mean(axis=0)
        consistency = float(np.linalg.norm(mean_up))
        if consistency >= 0.8:
            rotation = _rotation_from_vectors(mean_up, np.array([0.0, 0.0, 1.0]))
            orientation = {"method": "mean_camera_up_without_plane", "camera_up_consistency": consistency,
                           "warning": "No ground plane was found; the scene was levelled from camera up vectors only."}
        else:
            orientation = {"method": "not_aligned", "camera_up_consistency": consistency,
                           "warning": "No ground plane was found and camera up vectors vary; the scene may be tilted."}
        orientation["skipped_planes"] = skipped
    # Open3D RANSAC can leave floating-point status flags set; NumPy reports those
    # stale flags on the next BLAS call even when the returned coordinates are finite.
    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        rotated = points @ rotation.T
    if not np.isfinite(rotated).all():
        raise ValueError("Coordinate alignment produced non-finite point coordinates")
    extent_before = np.ptp(rotated, axis=0)
    if config.known_distance_m is not None and config.scale_reference_points is not None:
        reference = np.asarray(config.scale_reference_points, dtype=float)
        measured = float(np.linalg.norm(reference[1] - reference[0]))
        if measured <= 1e-12:
            raise ValueError("Scale reference points must be separated in SfM coordinates")
        scale = config.known_distance_m / measured
        unit = "m"
        calibrated = True
        scale_method = "user_known_distance_and_two_3d_reference_points"
    else:
        longest = float(np.max(extent_before))
        if longest <= 1e-12:
            raise ValueError("Cannot normalize a zero-size reconstruction")
        scale = config.normalized_extent / longest
        unit = "normalized_unit"
        calibrated = False
        scale_method = "normalized_longest_extent"
        measured = None
    scaled = rotated * scale
    minimum, maximum = scaled.min(axis=0), scaled.max(axis=0)
    translation = np.array([-(minimum[0] + maximum[0]) / 2.0,
                            -(minimum[1] + maximum[1]) / 2.0,
                            -minimum[2]])
    transform = np.eye(4)
    transform[:3, :3] = scale * rotation
    transform[:3, 3] = translation
    cloud.transform(transform)
    mesh.transform(transform)
    return transform, {"calibrated": calibrated, "unit": unit, "scale_method": scale_method,
                       "known_distance_m": config.known_distance_m, "measured_reference_distance_sfm": measured,
                       "scale_factor": scale, "ground_plane_estimated": plane is not None,
                       "ground_plane_coefficients_sfm": [float(x) for x in plane] if plane is not None else None,
                       "up_direction": orientation,
                       "coordinate_convention": "MuJoCo Z-up; XY centered; lowest reconstructed point at Z=0",
                       "transform_4x4": transform.tolist(),
                       "warning": None if calibrated else "Scale is normalized and is not a metric measurement."}


def generate_mesh(cloud, output_dir: Path, config: PipelineConfig, logger,
                  camera_centres: np.ndarray | None = None) -> tuple[Any, dict[str, Any]]:
    """Mesh a cloud with Poisson. Pass camera_centres only for dense clouds: normals then face the
    cameras, and surface that Poisson invents away from measured points is removed."""
    import open3d as o3d
    output_dir.mkdir(parents=True, exist_ok=True)
    start = time.perf_counter()
    if len(cloud.points) < 20:
        raise RuntimeError("At least 20 sparse points are required for a meaningful surface reconstruction")
    surface_cloud = cloud
    if len(cloud.points) > config.mesh_max_points:
        surface_cloud = cloud.farthest_point_down_sample(config.mesh_max_points, start_index=0)
    # Re-estimate normals on a slightly wider neighborhood before Poisson. Dense
    # MVS clouds can retain locally inconsistent normals from voxel filtering;
    # Open3D's Poisson solver may abort in native code when those are reused.
    normal_radius = config.voxel_size * 5 if camera_centres is not None else max(config.voxel_size * 8, 0.08)
    facing = np.asarray(surface_cloud.normals).copy()
    surface_cloud.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=normal_radius, max_nn=30))
    if camera_centres is not None and len(facing) == len(surface_cloud.points):
        _match_normal_directions(surface_cloud, facing)
    elif camera_centres is not None:
        _orient_normals_to_cameras(surface_cloud, camera_centres)
    else:
        surface_cloud.orient_normals_consistent_tangent_plane(min(30, max(4, len(surface_cloud.points) - 1)))
    # n_threads=1: the multithreaded solver randomly aborts the whole process
    # ("Failed to close loop"), which would take the API server down with it.
    mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(surface_cloud, depth=config.poisson_depth,
                                                                                scale=1.1, linear_fit=False, n_threads=1)
    densities = np.asarray(densities)
    if len(densities):
        keep_density = float(np.quantile(densities, 0.03))
        mesh.remove_vertices_by_mask(densities < keep_density)
    if camera_centres is not None:
        gap = np.asarray(o3d.geometry.PointCloud(mesh.vertices).compute_point_cloud_distance(surface_cloud))
        mesh.remove_vertices_by_mask(gap > config.voxel_size * 4)
        labels, sizes, _ = mesh.cluster_connected_triangles()
        sizes = np.asarray(sizes)
        if len(sizes):
            mesh.remove_triangles_by_mask(sizes[np.asarray(labels)] < 0.01 * sizes.max())
            mesh.remove_unreferenced_vertices()
    if len(mesh.triangles) > config.mesh_max_faces:
        mesh = mesh.simplify_quadric_decimation(config.mesh_max_faces)
    bounds = cloud.get_axis_aligned_bounding_box()
    bounds = bounds.scale(1.08, bounds.get_center())
    mesh = mesh.crop(bounds)
    raw_path = output_dir / "raw_mesh.ply"
    if not len(mesh.vertices) or not len(mesh.triangles):
        raise RuntimeError("Poisson reconstruction produced an empty mesh")
    if not o3d.io.write_triangle_mesh(str(raw_path), mesh, write_ascii=False):
        raise RuntimeError("Open3D failed to write raw mesh")
    mesh.remove_duplicated_vertices()
    mesh.remove_duplicated_triangles()
    mesh.remove_degenerate_triangles()
    mesh.remove_unreferenced_vertices()
    mesh.remove_non_manifold_edges()
    mesh.compute_vertex_normals()
    if not len(mesh.triangles):
        raise RuntimeError("Mesh cleanup removed every triangle")
    report = {"algorithm": "Open3D Poisson surface reconstruction from reconstructed point cloud",
              "input_point_count": int(len(cloud.points)),
              "surface_reconstruction_point_count": int(len(surface_cloud.points)),
              "surface_point_cap": int(config.mesh_max_points), "normal_estimation_radius": normal_radius,
              "warning": "Photogrammetric points do not guarantee complete surface coverage; this mesh is a rough envelope and may contain unsupported surfaces.",
              "vertices": int(len(mesh.vertices)), "faces": int(len(mesh.triangles)),
              "watertight": bool(mesh.is_watertight()), "processing_seconds": time.perf_counter()-start,
              "raw_mesh": str(raw_path)}
    logger.info("Generated mesh with %d vertices and %d faces", report["vertices"], report["faces"])
    write_json(output_dir / "mesh_report.json", report)
    return mesh, report
