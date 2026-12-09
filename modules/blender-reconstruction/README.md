# Blender Reconstruction

## Responsibility

Turn perception outputs and available scene information into organized 3D geometry and reusable assets suitable for simulation.

## Candidate capabilities

- Import or generate meshes from upstream geometry.
- Align, clean, scale, and organize assets.
- Create scene collections and object metadata.
- Assign materials where useful for visualization.
- Export assets plus a manifest describing their coordinate frame, units, scale, and transforms.

The reconstruction method is still to be selected. Do not assume that 2D detections alone provide enough information to reconstruct accurate 3D geometry.

## Inputs

- OpenCV perception artifacts.
- Camera calibration and coordinate transforms.
- Optional manual measurements or approved reference geometry.
- Reconstruction configuration.

## Outputs

- Native working scene when useful.
- Exported mesh/asset files in a team-approved format.
- Asset manifest with source references, units, transform, and validation status.
- Warnings for inferred, manually authored, or unavailable geometry.

## Codex-assisted scene work

The initial interactive path uses [blender-chatgpt-mcp](https://github.com/bakaroart/blender-chatgpt-mcp), a separate local MCP bridge registered in the Real2Sim Codex project config. Setup steps and limitations are documented in [Codex + Blender MCP workflow](../../docs/codex-blender-mcp.md).

The selected target is Blender **5.3.1**. The bridge upstream says Blender 5.1+ and reports tests on 5.1.2; Real2Sim has not yet validated 5.3.1. Keep this integration experimental until the manual compatibility slice succeeds.

The current bridge can inspect and edit scenes, render previews, and save `.blend` copies. It does not expose a Real2Sim-aware asset exporter or manifest generator. Export and metadata capture remain explicit handoff steps; do not describe this as an automated reconstruction pipeline.

## Boundary with MuJoCo

MuJoCo should consume exported assets and explicit scene/physics configuration. It should not depend on Blender being open or on hidden Blender object names.

## Acceptance checks

- Asset scale and coordinate frame are documented.
- Exports can be reopened by a clean downstream environment.
- Source observation references are preserved.
- Mesh validity and export warnings are recorded.
- No machine-specific file paths are required.
- Blender 5.3.1 and the selected bridge revision pass the documented manual validation slice before project use.

## Status

Planning only. First target: produce one simple, correctly scaled asset/scene and a manifest that the simulation module can load.
