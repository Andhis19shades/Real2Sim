from __future__ import annotations

import json
import os
import shutil
import threading
import time
import traceback
from dataclasses import replace
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .blender_process import process_with_blender
from .collision import generate_collision_meshes
from .common import make_logger, memory_mb, process_tree_memory_mb, sha256_file, software_versions, write_json
from .config import PipelineConfig
from .geometry import camera_centres_and_ups, extend_subject_region, find_ground_plane, find_subject_region, generate_mesh, normalize_geometry, process_point_cloud, robust_scene_radius, solid_parts, write_cloud
from .ingestion import prepare_input
from .mujoco_stage import build_mjcf, simulate_validation
from .reconstruction import run_sfm
from .texture import texture_from_openmvs


def run_pipeline(source: Path, run_root: Path, config: PipelineConfig | None = None,
                 status_callback: Callable[[dict[str, Any]], None] | None = None) -> dict[str, Any]:
    config = config or PipelineConfig()
    config.validate()
    run_root = run_root.resolve()
    # First, so a stop during this cleanup cannot leave an old result that looks complete.
    (run_root / "manifest.json").unlink(missing_ok=True)
    for generated in ("frames", "preprocessing", "reconstruction", "pointcloud", "mesh", "blender", "mujoco", "reports", "logs", "real_scale", "splats"):
        path = run_root / generated
        if path.exists(): shutil.rmtree(path)
    run_root.mkdir(parents=True, exist_ok=True)
    logger = make_logger(run_root / "logs" / "run.jsonl")
    manifest_path = run_root / "manifest.json"
    manifest: dict[str, Any] = {
        "job_id": run_root.name, "status": "running", "current_stage": "queued",
        "input": {"source": str(source)}, "configuration": config.to_dict(),
        "software_versions": software_versions(), "stages": [], "warnings": [], "errors": [],
        "metrics": {}, "artifacts": {}, "started_at_epoch_s": time.time(),
        "resource": {"rss_start_mb": memory_mb()},
    }

    def persist() -> None:
        write_json(manifest_path, manifest)
        if status_callback: status_callback(manifest)

    def stage(name: str, function: Callable[[], Any]) -> Any:
        started, memory_start = time.perf_counter(), process_tree_memory_mb()
        peak = {"rss_mb": memory_start}
        stop_monitor = threading.Event()

        def sample_process_tree() -> None:
            while not stop_monitor.wait(0.1):
                peak["rss_mb"] = max(peak["rss_mb"], process_tree_memory_mb())

        monitor = threading.Thread(target=sample_process_tree, name=f"rss-{name}", daemon=True)
        monitor.start()

        def finish_resource_sample() -> tuple[float, float]:
            stop_monitor.set()
            monitor.join()
            memory_end = process_tree_memory_mb()
            peak["rss_mb"] = max(peak["rss_mb"], memory_end)
            return memory_end, peak["rss_mb"]

        manifest["current_stage"] = name
        item = {"name": name, "status": "running", "started_epoch_s": time.time()}
        manifest["stages"].append(item)
        persist()
        logger.info("Stage started: %s", name)
        try:
            output = function()
            memory_end, memory_peak = finish_resource_sample()
            item.update({"status": "succeeded", "duration_s": time.perf_counter() - started,
                         "rss_start_process_tree_mb": memory_start, "rss_end_process_tree_mb": memory_end,
                         "rss_delta_process_tree_mb": memory_end - memory_start,
                         "rss_peak_process_tree_mb": memory_peak, "finished_epoch_s": time.time()})
            logger.info("Stage succeeded: %s", name)
            persist()
            return output
        except Exception as error:
            memory_end, memory_peak = finish_resource_sample()
            item.update({"status": "failed", "duration_s": time.perf_counter() - started,
                         "rss_start_process_tree_mb": memory_start, "rss_end_process_tree_mb": memory_end,
                         "rss_delta_process_tree_mb": memory_end - memory_start,
                         "rss_peak_process_tree_mb": memory_peak, "finished_epoch_s": time.time(),
                         "error_type": type(error).__name__, "error": str(error)})
            manifest["status"] = "failed"
            manifest["failed_stage"] = name
            manifest["errors"].append({"stage": name, "type": type(error).__name__, "message": str(error)})
            logger.exception("Stage failed: %s", name)
            persist()
            raise

    try:
        ingested = stage("input_validation_and_preprocessing", lambda: prepare_input(source, run_root, config, logger))
        manifest["input"].update({"dataset_id": ingested["report"]["dataset_id"],
                                  "unique_images": ingested["report"]["images_usable"],
                                  "image_report": "reports/input_report.json"})
        sfm = stage("camera_registration_and_sparse_sfm",
                    lambda: run_sfm(ingested["image_dir"], run_root / "reconstruction", config, logger,
                                    ingested.get("camera_calibration"), ingested.get("lens_groups")))
        manifest["metrics"]["registration_rate"] = sfm["report"]["registration_rate"]
        manifest["metrics"]["registered_images"] = sfm["report"]["registered_image_count"]
        manifest["metrics"]["reprojection_error_px"] = sfm["report"]["reprojection_error_px"]
        placed, supplied = sfm["report"]["registered_image_count"], sfm["report"]["input_image_count"]
        if placed < supplied / 2:
            manifest["warnings"].append(f"Only {placed} of {supplied} photos could be matched together, so parts of the "
                                        "scene are missing. Photos with more overlap would help.")
        if sfm["report"].get("camera_positions_uncertain"):
            manifest["warnings"].append("The camera positions are uncertain, so the model may look bent. "
                                        "Photos taken while moving around the scene would help.")
        if config.dense_reconstruction:
            if sfm["report"]["dense"]["completed"]:
                manifest["stages"].append({"name": "dense_mvs", "status": "succeeded",
                                           "duration_s": sfm["report"]["dense"]["duration_s"],
                                           "engine": sfm["report"]["dense"]["engine"],
                                           "point_count": sfm["report"]["dense"]["point_count"],
                                           "resource": sfm["report"]["dense"].get("resource")})
            else:
                warning = sfm["report"]["dense_limitation"]
                manifest["warnings"].append(warning)
                logger.warning(warning)
                manifest["stages"].append({"name": "dense_mvs", "status": "skipped", "reason": warning})
            persist()
        camera_poses = sfm["report"]["camera_poses"]
        subject = (find_subject_region(sfm["sparse_points"], camera_poses) if config.crop_to_subject
                   else {"found": False, "reason": "cropping is turned off"})
        dense_completed = sfm["report"]["dense"]["completed"]
        if placed < 15:
            manifest["warnings"].append(f"Only {placed} photos were used, so parts of the model may be missing. "
                                        "20 to 40 photos from all around give a more complete result.")
        elif config.crop_to_subject and subject.get("camera_spread_degrees", 180.0) < 60.0:
            manifest["warnings"].append("The photos show mostly one side, so the other sides are missing or incomplete.")
        # Dense clouds get detail relative to the size of what is shown; sparse ones keep the configured values.
        geometry_config, camera_centres = config, None
        if dense_completed:
            # Half the typical camera distance: a few close-up photos must not make the detail finer than was measured.
            size = (max(subject["radius"], 0.5 * subject["typical_camera_distance"]) if subject["found"]
                    else robust_scene_radius(sfm["points"]))
            geometry_config = replace(config, voxel_size=size / 150, mesh_max_points=max(config.mesh_max_points, 60_000),
                                      poisson_depth=max(config.poisson_depth, 9))
        if subject["found"]:
            ground, _ = find_ground_plane(sfm["sparse_points"], max(geometry_config.voxel_size * 2, 0.01), camera_poses)
            sample = sfm["points"][::max(1, len(sfm["points"]) // 200_000)]
            extend_subject_region(subject, np.vstack((sample, sfm["sparse_points"])), ground)
        if subject["found"] or dense_completed:
            # Lets the mesh stage remove surface that no photo measured, such as ground hidden under trees.
            camera_centres = camera_centres_and_ups(camera_poses)[0]
        if config.crop_to_subject and not subject["found"]:
            manifest["warnings"].append(f"The whole scene was reconstructed instead of one object: {subject['reason']}.")

        if dense_completed:
            # Keep the object (or the whole scene) without stray points, which would also throw off the scale.
            keep = np.ones(len(sfm["points"]), dtype=bool)
            if subject["found"]:
                keep = np.linalg.norm(sfm["points"] - np.asarray(subject["centre"]), axis=1) < subject["radius"]
            keep[keep] = solid_parts(sfm["points"][keep], geometry_config.voxel_size)
            if not subject["found"]:
                geometry_config = replace(geometry_config, voxel_size=robust_scene_radius(sfm["points"][keep]) / 150)

        def point_cloud_stage():
            pointcloud_dir = run_root / "pointcloud"
            pointcloud_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(sfm["cloud_path"], pointcloud_dir / "sparse_cloud.ply")
            if sfm.get("dense_cloud_path"):
                shutil.copy2(sfm["dense_cloud_path"], pointcloud_dir / "dense_cloud.ply")
            points, colors, normals = sfm["points"], sfm["colors"], sfm.get("normals")
            if dense_completed or subject["found"]:
                inside = keep if dense_completed else (
                    np.linalg.norm(points - np.asarray(subject["centre"]), axis=1) < subject["radius"])
                points, colors = points[inside], colors[inside] if len(colors) == len(inside) else colors
                normals = normals[inside] if normals is not None else None
                if dense_completed:
                    # For the website, so keep it light; dense_cloud.ply has every point.
                    step = max(1, -(-len(points) // 1_000_000))
                    write_cloud(pointcloud_dir / "dense_subject_cloud.ply", points[::step], colors[::step])
            cloud, report = process_point_cloud(points, colors, pointcloud_dir, geometry_config, logger, camera_centres, normals)
            report["subject_crop"] = subject
            report["source"] = (f"dense {sfm['report']['dense']['engine']}" if sfm.get("dense_cloud_path")
                                else "sparse SfM points")
            return cloud, report
        cloud, cloud_report = stage("point_cloud_processing", point_cloud_stage)
        mesh, mesh_report = stage("mesh_reconstruction_and_cleanup", lambda: generate_mesh(
            cloud, run_root / "mesh", geometry_config, logger, camera_centres))
        if dense_completed and config.texture_mesh and (run_root / "reconstruction" / "openmvs" / "undistorted").is_dir():
            def texture_stage():
                # Vertex colours stay available, so a texturing problem must not fail the run.
                try:
                    return texture_from_openmvs(run_root / "reconstruction" / "openmvs", run_root / "mesh" / "raw_mesh.ply",
                                        run_root / "mesh", config, logger)
                except Exception as error:
                    logger.exception("Photo texturing failed")
                    manifest["warnings"].append("Photo textures could not be added, so the model shows simpler colours: "
                                                f"{(str(error) or type(error).__name__).splitlines()[0][:200]}")
                    return None
            stage("photo_texturing", texture_stage)
        def normalize_and_export():
            transform, scale = normalize_geometry(
                cloud, mesh, geometry_config, camera_poses, sfm["sparse_points"] if subject["found"] and len(sfm["sparse_points"]) >= 50 else None)
            import open3d as o3d
            normalized_cloud_path = run_root / "pointcloud" / "processed_cloud.ply"
            if not o3d.io.write_point_cloud(str(normalized_cloud_path), cloud, write_ascii=False):
                raise RuntimeError("Failed to write normalized point cloud")
            normalized_mesh_path = run_root / "mesh" / "clean_mesh.obj"
            if not o3d.io.write_triangle_mesh(str(normalized_mesh_path), mesh, write_ascii=True, write_vertex_normals=False):
                raise RuntimeError("Failed to write cleaned normalized mesh")
            bounds = mesh.get_axis_aligned_bounding_box()
            point_bounds = cloud.get_axis_aligned_bounding_box()
            mesh_report.update({"normalized_vertices": int(len(mesh.vertices)), "normalized_faces": int(len(mesh.triangles)),
                                "normalized_bounds_min": bounds.min_bound.tolist(),
                                "normalized_bounds_max": bounds.max_bound.tolist()})
            cloud_report.update({"normalized_bounds_min": point_bounds.min_bound.tolist(),
                                 "normalized_bounds_max": point_bounds.max_bound.tolist(),
                                 "coordinate_unit": scale["unit"], "coordinate_transform_4x4": transform.tolist()})
            write_json(run_root / "mesh" / "mesh_report.json", mesh_report)
            write_json(run_root / "pointcloud" / "pointcloud_report.json", cloud_report)
            write_json(run_root / "reports" / "scale_report.json", scale)
            return normalized_mesh_path, bounds, scale
        normalized_mesh_path, bounds, scale_report = stage("coordinate_and_scale_normalization", normalize_and_export)
        manifest["scale"] = scale_report
        if not scale_report["calibrated"]:
            manifest["warnings"].append(scale_report["warning"])
        if scale_report["up_direction"]["warning"]:
            manifest["warnings"].append(scale_report["up_direction"]["warning"])
        stage("blender_headless_geometry_processing", lambda: process_with_blender(
            normalized_mesh_path, run_root / "blender", logger, required=config.require_blender))
        visual_path = run_root / "blender" / "visual_mesh.obj"
        collision_paths, collision_report = stage("collision_geometry_generation", lambda: generate_collision_meshes(
            mesh, run_root / "blender" / "collision", logger))
        for warning in collision_report["warnings"]: manifest["warnings"].append(warning)
        env_xml, validation_xml = stage("mjcf_generation_and_load", lambda: build_mjcf(
            run_root, visual_path, collision_paths, (bounds.min_bound, bounds.max_bound), config.simulation_timestep))
        def validate_simulation():
            result = simulate_validation(validation_xml, run_root / "reports" / "simulation_report.json",
                                         config.simulation_steps, logger)
            if result["probe_contact_steps"] == 0:
                raise RuntimeError("MuJoCo advanced without non-finite values, but the dynamic probe produced no contacts")
            return result
        sim_report = stage("mujoco_physics_validation", validate_simulation)
        manifest["metrics"].update({"sparse_point_count": sfm["report"]["sparse_point_count"],
                                    "processed_point_count": cloud_report["processed_point_count"],
                                    "mesh_vertices": mesh_report["normalized_vertices"],
                                    "mesh_faces": mesh_report["normalized_faces"],
                                    "collision_component_count": collision_report["component_count"],
                                    "mujoco_load_seconds": sim_report["model_load_seconds"],
                                    "simulation_steps": sim_report["steps_completed"],
                                    "probe_contact_steps": sim_report["probe_contact_steps"],
                                    "max_probe_contact_force_n": sim_report["max_probe_contact_force_n"]})
        if sfm["report"]["dense"]["completed"]:
            manifest["metrics"]["dense_point_count"] = sfm["report"]["dense"]["point_count"]
            manifest["metrics"]["dense_engine"] = sfm["report"]["dense"]["engine"]
        manifest["status"] = "succeeded"
        manifest["current_stage"] = "completed"
        manifest["finished_at_epoch_s"] = time.time()
        manifest["duration_s"] = manifest["finished_at_epoch_s"] - manifest["started_at_epoch_s"]
        manifest["resource"]["rss_end_mb"] = memory_mb()
        manifest["resource"]["rss_peak_process_tree_mb"] = max(
            (item.get("rss_peak_process_tree_mb", 0.0) for item in manifest["stages"]), default=0.0)
        manifest["artifacts"] = {str(path.relative_to(run_root)): str(path.relative_to(run_root))
                                 for path in sorted(run_root.rglob("*")) if path.is_file() and path.name != "manifest.json"}
        reprojection_mean = sfm["report"]["reprojection_error_px"]["mean"]
        summary = [f"# Real2Sim run {run_root.name}", "", f"Status: **{manifest['status']}**",
                   f"Dataset ID: `{manifest['input']['dataset_id']}`", f"Registered images: {sfm['report']['registered_image_count']}/{sfm['report']['input_image_count']}",
                   f"Registration rate: {sfm['report']['registration_rate']:.1%}",
                   f"Observed mean reprojection error: {reprojection_mean:.4f} px" if reprojection_mean is not None else "Observed mean reprojection error: unavailable",
                   f"Sparse points: {sfm['report']['sparse_point_count']}",
                   f"Processed points: {cloud_report['processed_point_count']}",
                   f"Mesh: {mesh_report['normalized_vertices']} vertices, {mesh_report['normalized_faces']} faces",
                   f"Scale: {scale_report['unit']} ({'calibrated' if scale_report['calibrated'] else 'uncalibrated normalized units'})",
                   f"MuJoCo: {sim_report['steps_completed']} steps; probe contacts in {sim_report['probe_contact_steps']} steps",
                   f"Total duration: {manifest['duration_s']:.2f} s",
                   f"RSS: {manifest['resource']['rss_start_mb']:.1f} MB start, {manifest['resource']['rss_end_mb']:.1f} MB finish",
                   f"Sampled process-tree peak RSS: {manifest['resource']['rss_peak_process_tree_mb']:.1f} MB",
                   "", "## Stage durations",
                   *(f"- {item['name']}: {item['duration_s']:.2f} s ({item['status']})"
                     for item in manifest["stages"] if item.get("duration_s") is not None),
                   "", "## Warnings", *(f"- {warning}" for warning in manifest["warnings"]),
                   "", "## Outputs", "- `mujoco/environment.xml`", "- `mujoco/validation_scene.xml`",
                   "- `blender/processed_environment.blend`", "- `pointcloud/processed_cloud.ply`", "- `mesh/clean_mesh.obj`"]
        (run_root / "reports" / "summary.md").write_text("\n".join(summary) + "\n", encoding="utf-8")
        manifest["artifacts"] = {str(path.relative_to(run_root)): str(path.relative_to(run_root))
                                 for path in sorted(run_root.rglob("*")) if path.is_file() and path.name != "manifest.json"}
        manifest["artifact_hashes"] = {str(path.relative_to(run_root)): {
                                           "sha256": sha256_file(path), "size_bytes": path.stat().st_size}
                                       for path in sorted(run_root.rglob("*"))
                                       if path.is_file() and path.name != "manifest.json"}
        write_json(run_root / "manifest.json", manifest)
        logger.info("Run completed in %.2f s", manifest["duration_s"])
        return manifest
    except Exception:
        if manifest["status"] != "failed":
            manifest["status"] = "failed"
            manifest["errors"].append({"stage": manifest["current_stage"], "message": traceback.format_exc()[-8000:]})
        manifest["finished_at_epoch_s"] = time.time()
        manifest["duration_s"] = manifest["finished_at_epoch_s"] - manifest["started_at_epoch_s"]
        manifest["resource"]["rss_end_mb"] = memory_mb()
        manifest["resource"]["rss_peak_process_tree_mb"] = max(
            (item.get("rss_peak_process_tree_mb", 0.0) for item in manifest["stages"]), default=0.0)
        failed_stage = manifest.get("failed_stage", manifest["current_stage"])
        summary = [f"# Real2Sim run {run_root.name}", "", f"Status: **{manifest['status']}**",
                   f"Failed stage: `{failed_stage}`", f"Total duration: {manifest['duration_s']:.2f} s",
                   f"Sampled process-tree peak RSS: {manifest['resource']['rss_peak_process_tree_mb']:.1f} MB",
                   "", "## Stage durations",
                   *(f"- {item['name']}: {item['duration_s']:.2f} s ({item['status']})"
                     for item in manifest["stages"] if item.get("duration_s") is not None),
                   "", "## Errors", *(f"- {error.get('stage', 'pipeline')}: {error.get('type', 'Error')}: {error.get('message', '')}"
                                          for error in manifest["errors"]),
                   "", "## Warnings", *(f"- {warning}" for warning in manifest["warnings"])]
        report_path = run_root / "reports" / "summary.md"
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text("\n".join(summary) + "\n", encoding="utf-8")
        manifest["artifacts"] = {str(path.relative_to(run_root)): str(path.relative_to(run_root))
                                 for path in sorted(run_root.rglob("*")) if path.is_file() and path.name != "manifest.json"}
        manifest["artifact_hashes"] = {str(path.relative_to(run_root)): {
                                           "sha256": sha256_file(path), "size_bytes": path.stat().st_size}
                                       for path in sorted(run_root.rglob("*"))
                                       if path.is_file() and path.name != "manifest.json"}
        persist()
        raise
