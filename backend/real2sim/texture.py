from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import numpy as np

from .common import write_json
from .config import PipelineConfig

GAP = 2  # spare pixels around each patch, so neighbouring patches do not bleed into each other


def _load_views(model_dir: Path, image_dir: Path) -> list[dict[str, Any]]:
    """Pinhole cameras of the undistorted photos."""
    import pycolmap
    model = pycolmap.Reconstruction(str(model_dir))
    views = []
    for image in sorted(model.images.values(), key=lambda item: item.name):
        path = image_dir / image.name
        if path.is_file():
            views.append({"path": path, "pose": np.asarray(image.cam_from_world().matrix(), dtype=float),
                          "intrinsics": np.asarray(model.cameras[image.camera_id].calibration_matrix(), dtype=float)})
    return views


def _project(points: np.ndarray, view: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        local = points @ view["pose"][:, :3].T + view["pose"][:, 3]
        depth = local[:, 2]
        pixels = local @ view["intrinsics"].T
        return pixels[:, :2] / np.where(np.abs(depth) > 1e-9, depth, 1e-9)[:, None], depth


def _averager(faces: np.ndarray):
    """Function averaging per-face values over neighbouring faces, by way of the vertices they share."""
    used, compact = np.unique(faces, return_inverse=True)
    compact = compact.reshape(-1, 3)
    by_vertex = np.argsort(compact.ravel(), kind="stable")
    owners = by_vertex // 3
    starts = np.searchsorted(compact.ravel()[by_vertex], np.arange(len(used)))
    shares = np.diff(np.append(starts, len(faces) * 3))[:, None].astype(np.float32)

    def average(values: np.ndarray, rounds: int) -> np.ndarray:
        for _ in range(rounds):
            at_vertices = np.add.reduceat(values[owners], starts, axis=0) / shares
            values = (at_vertices[compact[:, 0]] + at_vertices[compact[:, 1]] + at_vertices[compact[:, 2]]) / np.float32(3)
        return values
    return average


def _seen_only_from_behind(vertices, faces, views, average) -> np.ndarray:
    """Faces whose back is in plain view of several cameras while no camera sees their front.

    A real surface was measured from its front, so these are wrong surfaces that hang in front of real ones."""
    import open3d as o3d
    centres = vertices[faces].mean(axis=1)
    normals = np.cross(vertices[faces[:, 1]] - vertices[faces[:, 0]], vertices[faces[:, 2]] - vertices[faces[:, 0]])
    normals = average((normals / np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)).astype(np.float32), 4)
    scene = o3d.t.geometry.RaycastingScene(nthreads=4)
    scene.add_triangles(o3d.core.Tensor(vertices.astype(np.float32)), o3d.core.Tensor(faces.astype(np.uint32)))
    size = float(np.linalg.norm(np.ptp(vertices, axis=0)))
    seen = np.zeros((len(faces), 2), dtype=np.float32)  # number of cameras that see the front, and the back
    for view in views:
        pixels, depth = _project(centres, view)
        frame = 2 * view["intrinsics"][:2, 2]
        towards = -view["pose"][:, :3].T @ view["pose"][:, 3] - centres
        distance = np.linalg.norm(towards, axis=1)
        towards /= np.maximum(distance[:, None], 1e-12)
        facing = np.einsum("ni,ni->n", normals, towards)
        inside = np.flatnonzero((depth > 0) & (pixels > 0).all(axis=1) & (pixels < frame).all(axis=1) & (np.abs(facing) > 0.1))
        if not len(inside):
            continue
        rays = np.hstack((centres[inside] + towards[inside] * size * 0.006, towards[inside])).astype(np.float32)
        clear = inside[~scene.test_occlusions(o3d.core.Tensor(rays), 0.0, float(distance.max())).numpy()]
        seen[clear, (facing[clear] < 0).astype(int)] += 1
    seen = average(seen, 4)
    return (seen[:, 1] >= 3) & (seen[:, 0] < 0.1 * seen[:, 1])


def _score_views(vertices, faces, vertex_colors, views, average) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """How well each photo shows each face (0 = not visible), a colour gain per photo, and smoothed normals."""
    import cv2
    import open3d as o3d
    centres = vertices[faces].mean(axis=1)
    normals = np.cross(vertices[faces[:, 1]] - vertices[faces[:, 0]], vertices[faces[:, 2]] - vertices[faces[:, 0]])
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    # Smooth normals: small bumps should not make neighbouring faces prefer different photos.
    smooth = average(normals.astype(np.float32), 12)
    smooth /= np.maximum(np.linalg.norm(smooth, axis=1, keepdims=True), 1e-9)
    surface_colors = vertex_colors[faces].mean(axis=1) * 255.0
    scene = o3d.t.geometry.RaycastingScene(nthreads=4)
    scene.add_triangles(o3d.core.Tensor(vertices.astype(np.float32)), o3d.core.Tensor(faces.astype(np.uint32)))
    size = float(np.linalg.norm(np.ptp(vertices, axis=0)))
    scores = np.zeros((len(faces), len(views)), dtype=np.float32)
    gains = np.ones((len(views), 3))
    for number, view in enumerate(views):
        photo = cv2.imread(str(view["path"]), cv2.IMREAD_COLOR)
        if photo is None:
            continue
        height, width = photo.shape[:2]
        pixels, depth = _project(centres, view)
        eye = -view["pose"][:, :3].T @ view["pose"][:, 3]
        towards = eye - centres
        distance = np.linalg.norm(towards, axis=1)
        towards /= np.maximum(distance[:, None], 1e-12)
        facing = np.einsum("ni,ni->n", smooth, towards)
        candidate = np.flatnonzero((depth > 0) & (facing > 0.15) & (pixels > 4).all(axis=1)
                                   & (pixels[:, 0] < width - 5) & (pixels[:, 1] < height - 5))
        if not len(candidate):
            continue
        # Start each ray a little off the surface, so roughness does not count as something in the way.
        start = centres[candidate] + towards[candidate] * size * 0.006
        rays = np.hstack((start, towards[candidate])).astype(np.float32)
        blocked = scene.test_occlusions(o3d.core.Tensor(rays), 0.0, float(distance.max())).numpy()
        visible = candidate[~blocked]
        if len(visible) < 50:
            continue
        x, y = pixels[visible].astype(int).T
        soft = cv2.blur(photo, (5, 5))
        # Local detail is comparable between photos of the same surface, and is low where a photo is blurred.
        detail = cv2.blur(np.abs(cv2.Laplacian(cv2.cvtColor(photo, cv2.COLOR_BGR2GRAY), cv2.CV_32F)), (31, 31))
        seen, expected = soft[y, x, ::-1].astype(float), surface_colors[visible]
        usable = (seen.min(axis=1) > 8) & (seen.max(axis=1) < 245) & (expected.min(axis=1) > 8)
        if usable.sum() > 200:
            gains[number] = np.clip(np.median(expected[usable] / seen[usable], axis=0), 0.75, 1.33)
        difference = np.abs(seen * gains[number] - expected).mean(axis=1)
        resolution = view["intrinsics"][0, 0] / distance[visible]
        scores[visible, number] = (resolution * facing[visible] * np.sqrt(detail[y, x] + 1.0)
                                   * np.exp(-(difference / 45.0) ** 2) + 1e-6)
    best = scores.max()
    return (scores / best if best > 0 else scores), gains, smooth


def _choose_views(scores: np.ndarray, centres: np.ndarray, normals: np.ndarray, average) -> np.ndarray:
    """One photo per face (-1 = none), preferring the same photo over large areas of similar direction."""
    visible = scores > 0
    size = float(np.linalg.norm(np.ptp(centres, axis=0)))
    axis = np.abs(normals).argmax(axis=1)
    side = axis * 2 + (normals[np.arange(len(normals)), axis] < 0)
    # Decide on coarse cells first: that is fast, and it lets one photo win a whole region.
    step = size / 90
    while True:
        grid = np.column_stack((np.floor((centres - centres.min(axis=0)) / step).astype(np.int64), side))
        _, cell = np.unique(grid @ np.array([1, 1000, 1_000_000, 1_000_000_000]), return_inverse=True)
        cells = int(cell.max()) + 1
        if cells <= 6000:
            break
        step *= 1.15
    share = np.bincount(cell, minlength=cells).astype(np.float32)[:, None]

    def per_cell(values: np.ndarray) -> np.ndarray:
        order = np.argsort(cell, kind="stable")
        return np.add.reduceat(values[order], np.searchsorted(cell[order], np.arange(cells)), axis=0) / share

    middle, direction, quality = per_cell(centres), per_cell(normals), per_cell(scores)
    direction /= np.maximum(np.linalg.norm(direction, axis=1, keepdims=True), 1e-9)
    squared = (middle ** 2).sum(axis=1)
    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        gap = np.maximum(squared[:, None] + squared[None] - 2 * middle @ middle.T, 0)
        alike = np.maximum(direction @ direction.T, 0) ** 4
    near = (np.exp(-gap / (2 * (0.06 * size) ** 2)) * alike * share.T).astype(np.float32)
    near /= near.sum(axis=1, keepdims=True)
    regional = near @ quality
    regional /= np.maximum(regional.max(axis=1, keepdims=True), 1e-12)
    regional[quality <= 0] = 0
    choice = regional.argmax(axis=1)
    for _ in range(15):
        votes = np.zeros_like(regional)
        votes[np.arange(cells), choice] = 1
        combined = regional + 1.5 * (near @ votes)
        combined[quality <= 0] = -1
        choice = combined.argmax(axis=1)
    preference = combined[cell]
    # Then settle each face, which may not be visible in its cell's photo, together with its neighbours.
    preference[~visible] = -1
    labels = np.where(visible.any(axis=1), preference.argmax(axis=1), -1)
    for _ in range(6):
        votes = np.zeros_like(scores)
        known = np.flatnonzero(labels >= 0)
        votes[known, labels[known]] = 1
        combined = preference + 1.5 * average(votes, 3)
        combined[~visible] = -1
        labels = np.where(visible.any(axis=1), combined.argmax(axis=1), -1)
    return labels


def _pack(sizes: np.ndarray, width: int) -> tuple[np.ndarray, int]:
    """Top-left corner of each (width, height) box, placed in rows from tallest to shortest."""
    corners = np.zeros_like(sizes)
    x = y = row = 0
    for index in np.argsort(-sizes[:, 1], kind="stable"):
        if x + sizes[index, 0] > width:
            x, y, row = 0, y + row, 0
        corners[index] = x, y
        x += sizes[index, 0]
        row = max(row, sizes[index, 1])
    return corners, int(y + row)


def texture_mesh(views: list[dict[str, Any]], mesh_path: Path, output_dir: Path, config: PipelineConfig,
                 logger) -> dict[str, Any]:
    """Project the photos onto the mesh. Writes textured_mesh.ply (texture coordinates s,t) and texture.jpg."""
    import cv2
    import open3d as o3d

    started = time.perf_counter()
    mesh = o3d.io.read_triangle_mesh(str(mesh_path))
    vertices, faces = np.asarray(mesh.vertices), np.asarray(mesh.triangles)
    if not views or not len(faces) or not mesh.has_vertex_colors():
        raise RuntimeError("there are no photos or no coloured surface to texture")
    average = _averager(faces)
    wrong = _seen_only_from_behind(vertices, faces, views, average)
    if 0 < wrong.sum() < 0.3 * len(faces):
        faces = faces[~wrong]
        average = _averager(faces)
    else:
        wrong[:] = False
    count = len(faces)

    scores, gains, normals = _score_views(vertices, faces, np.asarray(mesh.vertex_colors), views, average)
    labels = _choose_views(scores, vertices[faces].mean(axis=1), normals, average)
    covered = labels >= 0
    seen_share = float(covered.mean())
    # A flight in one direction never sees the backs of buildings, so well under half can still be a good result.
    if seen_share < 0.35:
        raise RuntimeError(f"the photos cover only {seen_share:.0%} of the surface")

    # Patches: connected faces that use the same photo.
    split, split_faces = np.unique(faces.astype(np.int64) + (labels[:, None].astype(np.int64) + 1) * len(vertices), return_inverse=True)
    separated = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(vertices[split % len(vertices)]),
                                          o3d.utility.Vector3iVector(split_faces.reshape(-1, 3).astype(np.int32)))
    patch = np.asarray(separated.cluster_connected_triangles()[0]).copy()
    patch[~covered] = -1
    kept, patch_index = np.unique(patch[covered], return_inverse=True)
    coordinates = np.zeros((count, 3, 2))
    for number, view in enumerate(views):
        mine = np.flatnonzero(labels == number)
        if len(mine):
            coordinates[mine] = _project(vertices[faces[mine].ravel()], view)[0].reshape(-1, 3, 2)
    corners = coordinates[covered]
    low, high = np.full((len(kept), 2), np.inf), np.full((len(kept), 2), -np.inf)
    np.minimum.at(low, patch_index, corners.min(axis=1))
    np.maximum.at(high, patch_index, corners.max(axis=1))
    patch_view = np.empty(len(kept), dtype=int)
    patch_view[patch_index] = labels[covered]
    # Shrink all patches together if they would not fit the largest allowed texture.
    limit, scale = config.texture_max_size, 1.0
    while True:
        sizes = np.ceil((high - low) * scale).astype(int) + 2 * GAP + 1
        width = int(min(limit, max(sizes[:, 0].max(), np.sqrt(sizes.prod(axis=1).sum()) * 1.1)))
        placed, height = _pack(sizes, width)
        if height + 8 <= limit and sizes[:, 0].max() <= width:
            break
        scale *= 0.92
    atlas = np.full((height + 8, width, 3), 90, np.uint8)  # the last rows stay grey, for surface no photo shows
    for number, view in enumerate(views):
        patches = np.flatnonzero(patch_view == number)
        if not len(patches):
            continue
        photo = cv2.imread(str(view["path"]), cv2.IMREAD_COLOR)
        photo = np.clip(photo * gains[number][::-1], 0, 255).astype(np.uint8)
        for index in patches:
            # Atlas pixel (i, j) shows photo position low + (i - GAP) / scale.
            transform = np.array([[1 / scale, 0, low[index, 0] - GAP / scale], [0, 1 / scale, low[index, 1] - GAP / scale]])
            x, y = placed[index]
            atlas[y:y + sizes[index, 1], x:x + sizes[index, 0]] = cv2.warpAffine(
                photo, transform, tuple(int(value) for value in sizes[index]),
                flags=(cv2.INTER_AREA if scale < 0.6 else cv2.INTER_LINEAR) | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    pixels = np.empty((count, 3, 2))
    pixels[covered] = (corners - low[patch_index][:, None]) * scale + GAP + placed[patch_index][:, None]
    pixels[~covered] = (4.0, height + 4.0)
    # Photo positions are measured from pixel corners in COLMAP, and v counts up from the bottom of the image.
    s = (pixels[..., 0] / width).astype("<f4")
    t = (1.0 - pixels[..., 1] / atlas.shape[0]).astype("<f4")

    # One vertex per position and texture coordinate, which is what WebGL needs.
    table = np.empty(count * 3, dtype=[("vertex", "<i4"), ("s", "<f4"), ("t", "<f4")])
    table["vertex"], table["s"], table["t"] = faces.ravel(), s.ravel(), t.ravel()
    unique, index = np.unique(table, return_inverse=True)
    points = np.empty(len(unique), dtype=[(name, "<f4") for name in "xyzst"])
    for column, axis in enumerate("xyz"):
        points[axis] = vertices[unique["vertex"], column]
    points["s"], points["t"] = unique["s"], unique["t"]
    rows = np.empty(count, dtype=[("count", "u1"), ("index", "<i4", (3,))])
    rows["count"], rows["index"] = 3, index.reshape(-1, 3)
    output_dir.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(output_dir / "texture.jpg"), atlas, [cv2.IMWRITE_JPEG_QUALITY, 92]):
        raise RuntimeError("the texture image could not be saved")
    properties = "".join(f"property float {name}\n" for name in "xyzst")
    header = (f"ply\nformat binary_little_endian 1.0\nelement vertex {len(points)}\n{properties}"
              f"element face {count}\nproperty list uchar int vertex_indices\nend_header\n")
    (output_dir / "textured_mesh.ply").write_bytes(header.encode("ascii") + points.tobytes() + rows.tobytes())
    report = {"engine": "Real2Sim photo projection", "texture_size": [width, int(atlas.shape[0])], "faces": count,
              "faces_left_out_seen_only_from_behind": int(wrong.sum()),
              "patches": int(len(kept)), "photos_used": int(len(np.unique(patch_view))), "texture_scale": scale,
              "surface_covered_by_photos": seen_share, "duration_s": time.perf_counter() - started}
    write_json(output_dir / "texture_report.json", report)
    logger.info("Textured %d faces from %d photos in %d patches", count, report["photos_used"], len(kept))
    return report


def texture_from_openmvs(scene_dir: Path, mesh_path: Path, output_dir: Path, config: PipelineConfig, logger) -> dict[str, Any]:
    root = scene_dir / "undistorted"
    if not (root / "sparse").is_dir():
        raise RuntimeError("the undistorted photos are missing")
    return texture_mesh(_load_views(root / "sparse", root / "images"), mesh_path, output_dir, config, logger)
