# Real2Sim Data Contracts

This document defines how modules hand work to one another. These are **initial proposals**, not frozen schemas. Agree on the conventions before relying on them in production code.

## 1. Contract rules

Every handoff must state:
- Schema name and version.
- Run ID and producing module.
- Input artifact references.
- File format and units.
- Coordinate frame and transformation metadata where applicable.
- Creation time and tool version.
- Validation status and warnings.

Prefer machine-readable JSON manifests next to large binary artifacts. Keep large videos, meshes, textures, and model checkpoints outside ordinary Git history.

## 2. Coordinate and unit policy (proposal)

The team should adopt and document one canonical world frame before implementing cross-tool transforms.

Suggested baseline:
- Physical lengths: meters.
- Time: seconds.
- Mass: kilograms.
- Angles: radians.
- World frame: right-handed, Z-up.
- Image frame: origin at the top-left, x increases right, y increases down.
- Camera frame and camera-to-world transform: explicitly declared, never inferred.

This is a proposal to review with the team. Blender, OpenCV, and the simulator may use different local conventions; store explicit transforms rather than assuming they match.

## 3. Stage handoffs

| Producer | Consumer | Handoff |
|---|---|---|
| Capture | OpenCV | Source media + capture manifest + calibration |
| OpenCV | Blender | Observation manifest + frame references + measurements |
| Blender | MuJoCo | Asset manifest + exported geometry + transforms |
| MuJoCo | Validation | Simulation configuration + state/sensor outputs |
| Capture and MuJoCo | Validation | Matched reference and simulation data |
| All modules | Orchestrator | Stage status, logs, artifact manifest |

## 4. Example run manifest

The following illustrates the intended shape. It is not yet a validated JSON Schema.

```json
{
  "schema_name": "real2sim.run",
  "schema_version": "0.1.0",
  "run_id": "example-run-001",
  "created_at": "2026-01-01T00:00:00Z",
  "status": "created",
  "source": {
    "media": [],
    "calibration": null,
    "metadata": {}
  },
  "toolchain": {},
  "artifacts": [],
  "warnings": []
}
```

## 5. Example perception result

Coordinates must specify whether they are pixels, normalized image coordinates, camera-space values, or world-space values. Confidence is included only when the producing algorithm provides it.

```json
{
  "schema_name": "real2sim.perception",
  "schema_version": "0.1.0",
  "run_id": "example-run-001",
  "source_frame": {
    "file": "input/frame_000001.png",
    "index": 1,
    "width_px": 1920,
    "height_px": 1080
  },
  "coordinate_space": "image_pixels",
  "observations": [],
  "calibration_reference": null,
  "warnings": []
}
```

An observation should identify its type, geometry representation, source frame, and optional confidence. Do not mix pixel and metric coordinates in the same unlabelled field.

## 6. Example asset manifest

```json
{
  "schema_name": "real2sim.asset",
  "schema_version": "0.1.0",
  "run_id": "example-run-001",
  "asset_id": "object-001",
  "files": [],
  "units": "meter",
  "coordinate_frame": "project_world",
  "transform": {
    "translation": [0.0, 0.0, 0.0],
    "rotation_xyzw": [0.0, 0.0, 0.0, 1.0],
    "scale": [1.0, 1.0, 1.0]
  },
  "source_observations": [],
  "warnings": []
}
```

The transform representation must be reviewed and then used consistently. If a module uses a different rotation convention, convert at the boundary and record it.

## 7. Simulation result requirements

A simulation result should record at least:
- Simulation run ID and source Real2Sim run ID.
- Scene/configuration file and hash.
- Simulator name and version.
- Timestep, duration, and relevant solver settings.
- Initial conditions and random seed, when applicable.
- Output channel names, units, coordinate frames, and sampling rate.
- Warnings, errors, and completion status.

## 8. Versioning

- Use semantic schema versions (major.minor.patch).
- A breaking field or meaning change increments the major version.
- An additive optional field increments the minor version.
- A documentation or clarification-only change increments the patch version.
- Never silently reinterpret an existing field.
- Keep example artifacts alongside schema definitions and validate them in tests.
