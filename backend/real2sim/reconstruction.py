from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

import numpy as np
import psutil

from .common import memory_mb, run_command, write_json
from .config import PipelineConfig

# OpenMVS copy kept with the project, used when no other location is configured.
PROJECT_OPENMVS_DIR = Path(__file__).resolve().parents[2] / "data" / "tooling" / "openmvs" / "bin"


def _camera_data(model) -> list[dict[str, Any]]:
    cameras = []
    for camera_id, camera in model.cameras.items():
        model_name = getattr(camera.model, "name", str(camera.model).split(".")[-1])
        cameras.append({"camera_id": int(camera_id), "model": str(model_name), "width": int(camera.width),
                        "height": int(camera.height), "parameters": [float(value) for value in camera.params]})
    return cameras


def _registered_image_names(model) -> list[str]:
    names = []
    for image in model.images.values():
        registered = getattr(image, "has_pose", None)
        if registered is None:
            raise RuntimeError("PyCOLMAP image objects do not expose pose registration state")
        if bool(registered() if callable(registered) else registered):
            names.append(str(image.name))
    return sorted(names)


def _point_records(model) -> tuple[np.ndarray, np.ndarray, list[float]]:
    points: list[list[float]] = []
    colors: list[list[float]] = []
    errors: list[float] = []
    for point in model.points3D.values():
        xyz = np.asarray(point.xyz, dtype=np.float64).reshape(3)
        if not np.isfinite(xyz).all():
            continue
        points.append(xyz.tolist())
        colors.append([float(c) / 255.0 for c in point.color])
        error = getattr(point, "error", None)
        if error is not None and np.isfinite(float(error)):
            errors.append(float(error))
    return np.asarray(points, dtype=np.float64), np.asarray(colors, dtype=np.float64), errors


class DenseUnavailable(RuntimeError):
    """Dense reconstruction cannot run here; the message is shown to the user as a warning."""


def _run_openmvs(model, model_path: Path, image_dir: Path, dense_root: Path, config: PipelineConfig,
                 logger) -> tuple[Path, np.ndarray, np.ndarray, np.ndarray | None, str | None]:
    import open3d as o3d

    interface, densify = _openmvs_executables(config)
    if interface is None or densify is None:
        raise DenseUnavailable("Dense reconstruction was requested, but this PyCOLMAP wheel has no CUDA/HIP support "
                               "and OpenMVS InterfaceCOLMAP/DensifyPointCloud were not found on PATH, in openmvs_bin_dir or in data/tooling/openmvs/bin.")
    available_gb = psutil.virtual_memory().available / 1024 ** 3
    if available_gb < config.dense_min_available_memory_gb:
        raise DenseUnavailable(f"Dense reconstruction was skipped because only {available_gb:.1f} GB of memory was free "
                               f"({config.dense_min_available_memory_gb:.1f} GB needed); this run uses the sparse point cloud instead.")
    dense_root.mkdir(parents=True, exist_ok=True)
    source_root, source_images = dense_root, image_dir.resolve()
    if any(getattr(camera.model, "name", str(camera.model).split(".")[-1]).upper() != "PINHOLE"
           for camera in model.cameras.values()):
        # OpenMVS reads only PINHOLE cameras; ordinary photos are solved with lens distortion.
        import pycolmap
        source_root = dense_root / "undistorted"
        options = pycolmap.UndistortCameraOptions()
        # Larger than the dense step needs (it scales them down itself), so photo textures stay sharp.
        options.max_image_size = config.texture_image_size if config.texture_mesh else config.dense_max_resolution
        pycolmap.undistort_images(str(source_root), str(model_path), str(image_dir), undistort_options=options)
        source_images = (source_root / "images").resolve()
    else:
        sparse_import = dense_root / "sparse"
        sparse_import.mkdir(parents=True, exist_ok=True)
        for filename in ("cameras.bin", "images.bin", "points3D.bin"):
            shutil.copy2(model_path / filename, sparse_import / filename)
    scene_path = dense_root / "scene.mvs"
    low_priority = ["nice", "-n", "10"] if shutil.which("nice") else []
    interface_result = run_command(
        [*low_priority, str(interface), "-i", str(source_root.resolve()), "-o", str(scene_path.resolve()),
         "--image-folder", str(source_images), "--max-threads", str(config.openmvs_max_threads)],
        timeout=300, logger=logger)
    run_command(
        [*low_priority, str(densify), "-i", scene_path.name, "-w", str(dense_root.resolve()),
         "--archive-type", "2", "--resolution-level", str(config.dense_resolution_level),
         "--min-resolution", str(config.dense_min_resolution),
         "--max-resolution", str(config.dense_max_resolution),
         "--number-views", str(config.dense_number_views),
         "--number-views-fuse", str(config.dense_number_views_fuse),
         "--iters", str(config.dense_iterations),
         "--geometric-iters", str(config.dense_geometric_iterations),
         # Keeps smooth surfaces such as a trackpad, which the default fusion drops; stray points are removed later.
         "--fusion-filter", "1",
         # Its automatic region cuts through objects that have one very detailed part; the pipeline crops later.
         "--estimate-roi", "0", "--crop-to-roi", "0",
         "--max-threads", str(config.openmvs_max_threads)],
        timeout=3600, logger=logger)
    dense_path = dense_root / "scene_dense.ply"
    if not dense_path.is_file():
        raise RuntimeError("OpenMVS reported success but did not write scene_dense.ply")
    cloud = o3d.io.read_point_cloud(str(dense_path))
    points = np.asarray(cloud.points, dtype=np.float64)
    colors = np.asarray(cloud.colors, dtype=np.float64)
    normals = np.asarray(cloud.normals, dtype=np.float64)
    finite = np.isfinite(points).all(axis=1)
    colors = colors[finite] if len(colors) == len(finite) else np.empty((0, 3), dtype=np.float64)
    normals = normals[finite] if len(normals) == len(finite) else None
    points = points[finite]
    if len(points) < 4:
        raise RuntimeError("OpenMVS produced too few finite points")
    # Depth maps are large intermediates (roughly 10 MB per photo) that nothing reads afterwards.
    for depth_map in dense_root.glob("depth*.dmap"):
        depth_map.unlink()
    (dense_root / "scene_dense.mvs").unlink(missing_ok=True)  # repeats scene_dense.ply in OpenMVS's own format
    version = next((line.strip() for line in (interface_result.stdout + interface_result.stderr).splitlines()
                    if "OpenMVS" in line and "v" in line), None)
    return dense_path, points, colors, normals, version


def _openmvs_or_warning(*arguments) -> tuple[tuple[Path, np.ndarray, np.ndarray, np.ndarray | None, str | None] | None, str | None]:
    """Dense detail is an improvement, not a requirement: on failure return a warning so the run continues sparse."""
    logger = arguments[-1]
    try:
        return _run_openmvs(*arguments), None
    except DenseUnavailable as error:
        return None, str(error)
    except Exception as error:  # any dense problem must leave the sparse result usable
        logger.exception("Dense reconstruction failed")
        summary = (f"timed out after {error.timeout:.0f} s" if isinstance(error, subprocess.TimeoutExpired)
                   else str(error).splitlines()[0][:300] if str(error) else type(error).__name__)
        return None, f"Dense reconstruction failed, so this run uses the sparse point cloud instead: {summary}"


def openmvs_tool(name: str, config: PipelineConfig) -> Path | None:
    configured_dir = Path(config.openmvs_bin_dir).expanduser() if config.openmvs_bin_dir else None

    for directory in (configured_dir, PROJECT_OPENMVS_DIR):
        candidate = directory / name if directory else None
        if candidate is not None and candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate.resolve()
    discovered = shutil.which(name)
    return Path(discovered).resolve() if discovered else None


def _openmvs_executables(config: PipelineConfig) -> tuple[Path | None, Path | None]:
    return openmvs_tool("InterfaceCOLMAP", config), openmvs_tool("DensifyPointCloud", config)


# A healthy model has 80 or more points for each placed photo. Below this, the camera positions cannot be trusted.
MIN_POINTS_PER_PHOTO = 20
# First guesses for the focal length, as a share of the long side: wide (drones, phones), normal and narrow.
FOCAL_GUESSES = (0.7, 0.85, 1.2)
COLLAPSED_MESSAGE = ("The camera positions could not be worked out from these photos, so there is no usable 3D model. "
                     "Photos taken while moving around the scene work best; flying or walking straight ahead, or "
                     "turning on the spot, gives too little depth.")


def _focal_shares(model) -> np.ndarray:
    return np.array([camera.params[0] / max(camera.width, camera.height) for camera in model.cameras.values()])


def _collapsed(model) -> bool:
    """Too few points, or a zoom no camera has: the photos hold no usable depth."""
    return (model is None or model.num_points3D() < MIN_POINTS_PER_PHOTO * max(1, model.num_reg_images())
            or not 0.3 < float(np.median(_focal_shares(model))) < 5.0)


def _lenses_disagree(model) -> bool:
    """Photos from one camera came out with very different zooms, which bends the model. Good runs stay under 0.17."""
    shares = _focal_shares(model)
    low, middle, high = np.percentile(shares, (10, 50, 90))
    return len(shares) >= 5 and len({(c.width, c.height) for c in model.cameras.values()}) == 1 and (high - low) / middle > 0.25


def _largest(models):
    return max(models.values(), key=lambda item: (item.num_reg_images(), item.num_points3D()), default=None)


def _solve_with_one_lens(image_dir: Path, work_dir: Path, threads: int, seed: int, logger):
    """Second attempt for photos that say nothing about their lens, such as frames from one video.

    With a separate lens for each photo, moving forward and zooming in look the same, and the camera path falls
    apart. One lens for all photos, held still while the photos are placed, avoids that. Returns the model and the
    database, or None when this does not apply or does not help."""
    import pycolmap
    from PIL import Image
    sizes = set()
    for path in image_dir.iterdir():
        if path.is_file():
            with Image.open(path) as image: sizes.add(image.size)
    if len(sizes) != 1:
        return None
    width, height = sizes.pop()
    if work_dir.exists(): shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True)
    database = work_dir / "database.db"
    options = pycolmap.ImageReaderOptions(
        camera_model="SIMPLE_RADIAL", camera_params=f"{FOCAL_GUESSES[0] * max(width, height)},{width / 2},{height / 2},0")
    pycolmap.extract_features(str(database), str(image_dir), device=pycolmap.Device.cpu, camera_model="SIMPLE_RADIAL",
                              extraction_options=pycolmap.FeatureExtractionOptions(use_gpu=False, num_threads=threads),
                              reader_options=options, camera_mode=pycolmap.CameraMode.SINGLE)
    pycolmap.match_exhaustive(str(database), device=pycolmap.Device.cpu,
                              matching_options=pycolmap.FeatureMatchingOptions(use_gpu=False, num_threads=threads))

    def place(name: str, lens: list[float]):
        db = pycolmap.Database.open(str(database))
        try:
            camera = db.read_all_cameras()[0]
            camera.params = lens
            camera.has_prior_focal_length = True
            db.update_camera(camera)
        finally:
            db.close()
        mapping = pycolmap.IncrementalPipelineOptions(min_num_matches=15, ba_global_max_num_iterations=50,
                                                      ba_use_gpu=False, random_seed=seed, num_threads=threads,
                                                      ba_refine_focal_length=False, ba_refine_extra_params=False)
        mapping.mapper.random_seed, mapping.mapper.num_threads = seed, threads
        mapping.mapper.init_min_tri_angle = 2.0  # a straight flight never sees anything from very different sides
        target = work_dir / name
        target.mkdir()
        return _largest(pycolmap.incremental_mapping(str(database), str(image_dir), str(target), options=mapping))

    total = sum(1 for path in image_dir.iterdir() if path.is_file())
    for ratio in FOCAL_GUESSES:
        model = place(f"guess_{ratio}", [ratio * max(width, height), width / 2, height / 2, 0.0])
        if _collapsed(model) or model.num_reg_images() < total / 2:
            logger.info("One shared lens with a focal guess of %.2f did not work", ratio)
            continue
        adjust = pycolmap.BundleAdjustmentOptions()
        adjust.print_summary = False
        adjust.refine_principal_point = False
        pycolmap.bundle_adjustment(model, adjust)
        lens = [float(value) for value in next(iter(model.cameras.values())).params]
        if not 0.3 < lens[0] / max(width, height) < 3.0 or abs(lens[3]) > 0.5:
            logger.info("One shared lens with a focal guess of %.2f gave an impossible lens", ratio)
            continue
        # Place the photos again with the measured lens: points rejected because of the guess now fit.
        final = place(f"measured_{ratio}", lens)
        if not _collapsed(final) and final.num_reg_images() >= model.num_reg_images():
            model = final
        return model, database
    return None


def run_sfm(image_dir: Path, output_dir: Path, config: PipelineConfig, logger,
            calibration: dict[str, Any] | None = None,
            lens_groups: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """lens_groups: photos known to share one lens, from group_by_lens. Not used with a supplied calibration."""
    try:
        import pycolmap
    except ImportError as error:
        raise RuntimeError("PyCOLMAP is required for sparse reconstruction") from error
    pycolmap.logging.minloglevel = pycolmap.logging.WARNING
    output_dir.mkdir(parents=True, exist_ok=True)
    database = output_dir / "database.db"
    sparse_root = output_dir / "sparse"
    if database.exists(): database.unlink()
    if sparse_root.exists(): shutil.rmtree(sparse_root)
    sparse_root.mkdir(parents=True)

    start = time.perf_counter()
    logger.info("PyCOLMAP %s CPU SfM: feature extraction", getattr(pycolmap, "__version__", "unknown"))
    reader_options = pycolmap.ImageReaderOptions()
    camera_mode = pycolmap.CameraMode.AUTO
    if calibration:
        first = next(image_dir.glob("*"), None)
        if first is None: raise ValueError("Image directory is empty")
        from PIL import Image
        with Image.open(first) as image:
            width, height = image.size
        image_sizes = set()
        for path in image_dir.iterdir():
            if path.is_file():
                with Image.open(path) as image: image_sizes.add(image.size)
        if len(image_sizes) != 1:
            raise ValueError("A single calibrated camera requires all processed images to share one resolution")
        scale_x = width / calibration["image_width"]
        scale_y = height / calibration["image_height"]
        if abs(scale_x - scale_y) > 1e-3:
            raise ValueError("Image dimensions do not preserve the supplied camera calibration aspect ratio")
        params = list(calibration["params"])
        intrinsic_parameter_count = {"SIMPLE_PINHOLE": 3, "PINHOLE": 4, "SIMPLE_RADIAL": 3,
                                     "RADIAL": 3, "OPENCV": 4, "OPENCV_FISHEYE": 4, "FULL_OPENCV": 4}[calibration["camera_model"]]
        params = [value * scale_x if index < intrinsic_parameter_count else value
                  for index, value in enumerate(params)]
        reader_options = pycolmap.ImageReaderOptions(camera_model=calibration["camera_model"],
                                                       camera_params=",".join(f"{value:.12g}" for value in params))
        camera_mode = pycolmap.CameraMode.SINGLE
    threads = min(os.cpu_count() or 1, config.sfm_max_threads)
    extraction_options = pycolmap.FeatureExtractionOptions(use_gpu=False, num_threads=threads)

    def extract(options, mode, names: list[str] | None = None) -> None:
        pycolmap.extract_features(str(database), str(image_dir), image_names=names or [], device=pycolmap.Device.cpu,
                                  camera_model=options.camera_model, extraction_options=extraction_options,
                                  reader_options=options, camera_mode=mode)

    groups = [] if calibration else lens_groups or []
    if groups:
        # One lens has one set of lens values. Solving them again for every photo leaves too little to place it with.
        from PIL import Image
        for group in groups:
            with Image.open(image_dir / group["images"][0]) as image:
                width, height = image.size
            options = pycolmap.ImageReaderOptions()
            if group["focal_ratio"]:
                options = pycolmap.ImageReaderOptions(
                    camera_model="SIMPLE_RADIAL",
                    camera_params=f"{group['focal_ratio'] * max(width, height):.6f},{width / 2},{height / 2},0")
            extract(options, pycolmap.CameraMode.SINGLE, group["images"])
        grouped = {name for group in groups for name in group["images"]}
        others = sorted(path.name for path in image_dir.iterdir() if path.is_file() and path.name not in grouped)
        if others:
            extract(reader_options, camera_mode, others)
        logger.info("%d photos share %d lens(es) named in their files; %d photos solved on their own",
                    len(grouped), len(groups), len(others))
    else:
        extract(reader_options, camera_mode)
    feature_seconds = time.perf_counter() - start
    logger.info("Feature extraction completed in %.2f s", feature_seconds)

    start = time.perf_counter()
    matching_options = pycolmap.FeatureMatchingOptions(use_gpu=False, num_threads=threads)
    pycolmap.match_exhaustive(str(database), matching_options=matching_options, device=pycolmap.Device.cpu)
    matching_seconds = time.perf_counter() - start
    db = pycolmap.Database.open(str(database))
    try:
        matching_stats = {"matched_image_pairs": int(db.num_matched_image_pairs()),
                          "verified_image_pairs": int(db.num_verified_image_pairs()),
                          "tentative_matches": int(db.num_matches()),
                          "verified_inlier_matches": int(db.num_inlier_matches())}
    finally:
        db.close()
    logger.info("Exhaustive matching completed in %.2f s", matching_seconds)

    start = time.perf_counter()
    mapping_options = pycolmap.IncrementalPipelineOptions(min_num_matches=15,
                                                           ba_global_max_num_iterations=50,
                                                           ba_use_gpu=False, random_seed=config.random_seed,
                                                           num_threads=threads)
    mapping_options.mapper.random_seed = config.random_seed
    mapping_options.mapper.num_threads = threads
    models = pycolmap.incremental_mapping(str(database), str(image_dir), str(sparse_root), options=mapping_options)
    model = _largest(models)
    model_id = next((key for key, item in models.items() if item is model), 0)
    recovered, unsure = False, False
    if (_collapsed(model) or _lenses_disagree(model)) and not calibration and not groups and matching_stats["verified_image_pairs"]:
        logger.warning("Solving each photo's lens separately gave %d points and no believable lens; trying one shared lens",
                       model.num_points3D() if model else 0)
        unsure = True
        retry = _solve_with_one_lens(image_dir, output_dir / "shared_lens", threads, config.random_seed, logger)
        if retry is not None and (_collapsed(model) or retry[0].num_reg_images() >= 0.9 * model.num_reg_images()):
            model, database = retry
            model_id, recovered, unsure = 0, True, False
            shutil.rmtree(sparse_root)
            logger.info("One shared lens worked: %d photos placed, %d points", model.num_reg_images(), model.num_points3D())
    mapping_seconds = time.perf_counter() - start
    if model is None:
        raise RuntimeError("These photos could not be matched to each other, so no 3D model could be built. "
                           "Use sharp photos of the same object or place, each overlapping the previous one by more than half.")
    points, colors, reprojection_errors = _point_records(model)
    if len(points) < 4:
        raise RuntimeError(f"Sparse reconstruction contains only {len(points)} finite 3D points")
    if _collapsed(model):
        raise RuntimeError(COLLAPSED_MESSAGE)
    model_path = sparse_root / str(model_id)
    model_path.mkdir(parents=True, exist_ok=True)
    model.write(str(model_path))
    cloud_path = output_dir / "sparse_cloud.ply"
    export_ply = getattr(model, "export_PLY", None)
    if callable(export_ply):
        export_ply(str(cloud_path))
    else:
        import open3d as o3d
        cloud = o3d.geometry.PointCloud()
        cloud.points = o3d.utility.Vector3dVector(points)
        if len(colors) == len(points): cloud.colors = o3d.utility.Vector3dVector(colors)
        if not o3d.io.write_point_cloud(str(cloud_path), cloud):
            raise RuntimeError("Open3D failed to write the sparse PLY")
    registered_names = _registered_image_names(model)
    all_names = sorted(p.name for p in image_dir.iterdir() if p.is_file())
    failed_names = sorted(set(all_names) - set(registered_names))
    poses = []
    for image in model.images.values():
        has_pose = getattr(image, "has_pose", False)
        if not bool(has_pose() if callable(has_pose) else has_pose): continue
        pose = np.asarray(image.cam_from_world().matrix(), dtype=float)
        if pose.shape == (3, 4): pose = np.vstack((pose, np.array([0.0, 0.0, 0.0, 1.0])))
        poses.append({"image": str(image.name), "camera_id": int(image.camera_id),
                      "camera_from_world_4x4": pose.tolist()})
    dense_path = None
    dense_points, dense_colors, dense_normals = points, colors, None
    dense_report = {"requested": bool(config.dense_reconstruction), "supported": bool(pycolmap.has_cuda),
                    "completed": False, "engine": None, "point_count": None, "duration_s": None}
    dense_limitation = None
    if config.dense_reconstruction:
        dense_started = time.perf_counter()
        dense_rss_start = memory_mb()
        if pycolmap.has_cuda:
            dense_root = output_dir / "dense"
            dense_root.mkdir(parents=True, exist_ok=True)
            pycolmap.undistort_images(str(dense_root), str(model_path), str(image_dir))
            dense_options = pycolmap.PatchMatchOptions(num_iterations=3, cache_size=4.0, geom_consistency=True)
            pycolmap.patch_match_stereo(str(dense_root), options=dense_options)
            dense_path = dense_root / "dense_cloud.ply"
            fused = pycolmap.stereo_fusion(str(dense_path), str(dense_root))
            dense_points, dense_colors, _ = _point_records(fused)
            dense_engine = "COLMAP Patch-Match Stereo"
        else:
            dense_result, dense_limitation = _openmvs_or_warning(
                model, model_path, image_dir, output_dir / "openmvs", config, logger)
            if dense_result is not None:
                dense_path, dense_points, dense_colors, dense_normals, dense_report["openmvs_version"] = dense_result
                dense_engine = "OpenMVS CPU multi-view stereo"
            if dense_limitation is not None:
                logger.warning(dense_limitation)
            else:
                dense_report["supported"] = True
        if dense_limitation is None:
            if len(dense_points) < 4:
                raise RuntimeError("Dense reconstruction completed without enough finite points")
            dense_report.update({"completed": True, "engine": dense_engine, "point_count": int(len(dense_points)),
                                 "artifact": str(dense_path), "duration_s": time.perf_counter() - dense_started})
        else:
            dense_report["duration_s"] = time.perf_counter() - dense_started
        dense_report["resource"] = {"rss_start_mb": dense_rss_start, "rss_end_mb": memory_mb()}
    stats = {"engine": "PyCOLMAP", "engine_version": getattr(pycolmap, "__version__", None),
             "compute": "CPU", "dense_supported_by_installed_wheel": bool(pycolmap.has_cuda),
             "dense": dense_report,
             "dense_limitation": dense_limitation,
             "model_id": int(model_id), "registered_image_count": len(registered_names),
             "input_image_count": len(all_names), "registered_images": registered_names,
             "failed_images": failed_names,
             "registration_rate": len(registered_names) / max(1, len(all_names)),
             "shared_lens_count": 1 if recovered else len(groups),
             "recovered_with_shared_lens": recovered, "camera_positions_uncertain": unsure,
             "camera_count": len(model.cameras), "cameras": _camera_data(model),
             "camera_poses": poses,
             "feature_matching": matching_stats,
             "sparse_point_count": int(len(points)), "reprojection_error_px": {
                 "mean": float(np.mean(reprojection_errors)) if reprojection_errors else None,
                 "median": float(np.median(reprojection_errors)) if reprojection_errors else None,
                 "sample_count": len(reprojection_errors)},
             "timings_s": {"feature_extraction": feature_seconds, "feature_matching": matching_seconds,
                           "incremental_mapping": mapping_seconds},
             "artifacts": {"database": str(database), "sparse_model": str(model_path),
                           "sparse_cloud": str(cloud_path)}}
    write_json(output_dir / "reconstruction_report.json", stats)
    logger.info("Registered %d/%d images; reconstructed %d sparse points", len(registered_names), len(all_names), len(points))
    return {"model": model, "sparse_points": points, "points": dense_points, "colors": dense_colors, "normals": dense_normals, "report": stats,
            "cloud_path": cloud_path, "dense_cloud_path": dense_path, "sparse_model_path": model_path}
