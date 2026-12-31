from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class PipelineConfig:
    schema_version: int = 1
    max_video_fps: float = 1.0
    max_frames: int = 120
    max_image_dimension: int = 2400
    min_width: int = 320
    min_height: int = 240
    blur_threshold: float = 30.0
    near_duplicate_hamming_distance: int = 4
    voxel_size: float = 0.01
    max_points: int = 200_000
    mesh_max_points: int = 12_000
    mesh_max_faces: int = 350_000
    poisson_depth: int = 8
    known_distance_m: float | None = None
    scale_reference_points: list[list[float]] | None = None
    normalized_extent: float = 1.0
    align_ground_plane: bool = True
    crop_to_subject: bool = True
    dense_reconstruction: bool = True
    openmvs_bin_dir: str | None = None
    dense_resolution_level: int = 0
    dense_min_resolution: int = 320
    dense_max_resolution: int = 1000
    dense_iterations: int = 3
    dense_geometric_iterations: int = 2
    dense_number_views: int = 6
    dense_number_views_fuse: int = 2
    openmvs_max_threads: int = 4
    texture_mesh: bool = True
    texture_image_size: int = 2000
    texture_max_size: int = 4096
    dense_min_available_memory_gb: float = 2.5
    sfm_max_threads: int = 4
    require_blender: bool = True
    simulation_steps: int = 500
    simulation_timestep: float = 0.002
    random_seed: int = 1729
    source_notes: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    def validate(self) -> None:
        if self.schema_version != 1:
            raise ValueError(f"Unsupported pipeline config schema_version: {self.schema_version}")
        if self.max_video_fps <= 0 or self.max_frames < 1:
            raise ValueError("Video fps and max_frames must be positive")
        if self.max_image_dimension < 64 or self.min_width < 1 or self.min_height < 1:
            raise ValueError("Image dimensions must be positive and max_image_dimension >= 64")
        if self.voxel_size < 0 or self.max_points < 3 or self.mesh_max_points < 20 or self.mesh_max_faces < 100:
            raise ValueError("voxel_size cannot be negative, max_points must be >= 3, mesh_max_points >= 20, and mesh_max_faces >= 100")
        if not 6 <= self.poisson_depth <= 12:
            raise ValueError("poisson_depth must be between 6 and 12")
        if self.known_distance_m is not None and self.known_distance_m <= 0:
            raise ValueError("known_distance_m must be positive")
        if self.scale_reference_points is not None:
            if len(self.scale_reference_points) != 2 or any(len(p) != 3 for p in self.scale_reference_points):
                raise ValueError("scale_reference_points must contain two XYZ points in SfM coordinates")
            if self.known_distance_m is None:
                raise ValueError("known_distance_m is required with scale_reference_points")
        if self.normalized_extent <= 0:
            raise ValueError("normalized_extent must be positive")
        if self.dense_resolution_level < 0 or self.dense_min_resolution < 1 or self.dense_max_resolution < self.dense_min_resolution:
            raise ValueError("Dense resolution settings must be positive and max must be >= min")
        if self.dense_iterations < 1 or self.dense_geometric_iterations < 0:
            raise ValueError("Dense iteration counts are invalid")
        if self.dense_number_views < 2 or self.dense_number_views_fuse < 2:
            raise ValueError("Dense view counts must be >= 2")
        if self.texture_image_size < self.dense_max_resolution or self.texture_max_size < 256:
            raise ValueError("texture_image_size must be >= dense_max_resolution and texture_max_size >= 256")
        if self.openmvs_max_threads < 1 or self.sfm_max_threads < 1:
            raise ValueError("openmvs_max_threads and sfm_max_threads must be >= 1")
        if self.simulation_steps < 1 or self.simulation_timestep <= 0:
            raise ValueError("Simulation steps and timestep must be positive")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> "PipelineConfig":
        allowed = cls.__dataclass_fields__.keys()
        config = cls(**{key: value for key, value in (data or {}).items() if key in allowed})
        config.validate()
        return config


def resolve_run_root(outputs_root: Path, job_id: str) -> Path:
    root = outputs_root.resolve()
    run_root = (root / job_id).resolve()
    if root not in run_root.parents or run_root == root:
        raise ValueError("Invalid job identifier")
    return run_root
