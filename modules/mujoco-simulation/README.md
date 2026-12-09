# MuJoCo Simulation

## Responsibility

Load reconstructed assets into a physics simulation, configure physical properties, execute a defined experiment, and export machine-readable results.

## Candidate capabilities

- Scene and body definition.
- Mesh/geometry asset loading.
- Collision and contact configuration.
- Mass, inertia, friction, and other physical parameters.
- Actuation and sensor configuration when required.
- Simulation execution and state/result recording.

The initial experiment and required physics must be selected before implementation.

## Inputs

- Blender-exported assets and asset manifest.
- Simulation scene/configuration.
- Physical parameters and initial conditions.
- Run metadata and random seed when applicable.

## Outputs

- Simulator configuration and version record.
- Run status, logs, warnings, and errors.
- State/sensor data with named channels, units, coordinate frames, and sampling information.
- References to the exact assets and configuration used.

## Boundary with integration

Expose a documented entry point that can be invoked by the orchestrator. Do not require the orchestrator to understand internal simulator implementation details.

## Acceptance checks

- A minimal scene loads in a clean supported environment.
- Asset paths resolve without machine-specific absolute paths.
- Physical parameters are explicit rather than hidden defaults.
- A small run can be repeated and its configuration is recorded.
- Failures and unsupported assets are reported clearly.

## Status

Planning only. First target: load one exported asset into one minimal scene and record a short, reproducible simulation.
