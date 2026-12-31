from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from .common import write_json


def generate_collision_meshes(mesh, output_dir: Path, logger) -> tuple[list[Path], dict[str, Any]]:
    import open3d as o3d
    output_dir.mkdir(parents=True, exist_ok=True)
    components: list[Any] = []
    method = "Open3D convex hull fallback"
    warnings: list[str] = []
    try:
        import coacd
        coacd.set_log_level("error")
        coacd_mesh = coacd.Mesh(np.asarray(mesh.vertices, dtype=np.float32), np.asarray(mesh.triangles, dtype=np.int32))
        results = coacd.run_coacd(coacd_mesh, threshold=0.05, max_convex_hull=32,
                                  preprocess_mode="auto", resolution=1000)
        for vertices, faces in results:
            part = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(np.asarray(vertices, dtype=float)),
                                             o3d.utility.Vector3iVector(np.asarray(faces, dtype=np.int32)))
            if len(part.vertices) >= 4 and len(part.triangles) >= 4:
                components.append(part)
        method = "CoACD convex decomposition"
    except ImportError:
        warnings.append("CoACD is unavailable; exported one convex hull for the complete mesh. Concavities are over-approximated.")
    except Exception as error:
        warnings.append(f"CoACD failed ({type(error).__name__}: {error}); exported one convex hull instead.")

    if not components:
        hull, _ = mesh.compute_convex_hull(joggle_inputs=True)
        components = [hull]
    paths: list[Path] = []
    for index, component in enumerate(components):
        component.remove_duplicated_vertices()
        component.remove_degenerate_triangles()
        component.remove_unreferenced_vertices()
        component.compute_vertex_normals()
        component.triangle_normals = o3d.utility.Vector3dVector()
        path = output_dir / f"collision_{index:03d}.obj"
        if not o3d.io.write_triangle_mesh(str(path), component, write_ascii=True, write_vertex_normals=False):
            raise RuntimeError(f"Failed to write collision component {path.name}")
        if len(component.vertices) < 4 or len(component.triangles) < 4:
            raise RuntimeError(f"Invalid collision component {path.name}")
        paths.append(path)
    report = {"method": method, "component_count": len(paths),
              "component_vertex_counts": [int(len(p.vertices)) for p in components],
              "component_face_counts": [int(len(p.triangles)) for p in components],
              "all_components_convex_hulls": True, "warnings": warnings,
              "alignment": "Collision vertices were generated from the normalized visual mesh in the same coordinates."}
    write_json(output_dir / "collision_report.json", report)
    for warning in warnings: logger.warning(warning)
    logger.info("Created %d validated convex collision component(s) via %s", len(paths), method)
    return paths, report
