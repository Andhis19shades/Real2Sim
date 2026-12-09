# Real-vs-Sim Validation

## Responsibility

Evaluate how closely the simulated environment or behavior matches the reference real-world observations.

## Candidate evaluation areas

- Geometry/shape and spatial alignment.
- Object pose or trajectory differences.
- Timing and motion differences.
- Contact or interaction outcomes, where relevant.
- Reproducibility and uncertainty.

Select metrics based on the first project use case. Do not add metrics merely because they are available.

## Inputs

- Reference observations and capture metadata.
- Reconstructed asset/scene metadata.
- Simulation outputs and configuration.
- Explicit alignment and comparison settings.

## Outputs

- Machine-readable metric results.
- Human-readable evaluation report.
- Plots or visual comparisons when useful.
- Missing-data notes, metric definitions, and known limitations.

## Acceptance checks

- Reference and simulation runs are explicitly paired.
- Alignment method and coordinate frames are documented.
- Metrics include units and mathematical definitions.
- Excluded samples and missing data are reported.
- A small test fixture verifies the metric implementation.

## Status

Planning only. First agree on one measurable property for the minimal vertical slice and define its metric before implementing evaluation.
