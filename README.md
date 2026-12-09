# Real2Sim

**A modular Real-to-Simulation pipeline that turns real-world observations into simulation-ready 3D environments.**

Real2Sim is a collaborative project to connect computer vision, 3D reconstruction, physics simulation, and application-level orchestration in one reproducible workflow.

The goal is not to run a collection of disconnected tools. Each stage must produce a documented output that the next stage can consume, while the integration layer coordinates the complete workflow.

> **Project status:** Repository foundation and architecture are being established. The module folders currently contain implementation briefs, not finished integrations. Tool choices and interfaces should be treated as the initial project plan until confirmed by the team.

## Pipeline at a glance

```mermaid
flowchart LR
    A["Real-world input\nImages / Video / Sensor data"] --> B["Capture & Ingestion"]
    B --> C["OpenCV Perception\nDetection / Geometry / Metadata"]
    C --> D["Blender Reconstruction\n3D Assets / Scene"]
    D --> E["MuJoCo Simulation\nPhysics / Contacts / Motion"]
    E --> F["Validation\nReal vs Sim"]
    F --> G["Unified Integration\nOne repeatable workflow"]
    G -. "feedback & revised parameters" .-> C
    G -. "asset updates" .-> D
```

## Planned modules

| Module | Responsibility | Main output |
|---|---|---|
| Real-world capture | Ingest source images, video, calibration, and metadata | Versioned input package |
| OpenCV perception | Extract image-space observations and scene measurements | Structured perception results |
| Blender reconstruction | Create, clean, and export 3D assets and scene geometry | Versioned 3D asset package |
| MuJoCo simulation | Assemble simulation scenes and run physics experiments | Simulation results and logs |
| Validation | Compare simulated observations against reference data | Metrics and evaluation report |
| Pipeline integration | Connect stages, manage configuration, and expose one entry point | End-to-end pipeline run |

Each module has its own brief under `modules/`. Shared formats and conventions belong under `shared/` and `docs/`.

## Repository layout

```text
Real2Sim/
├── .github/
│   └── pull_request_template.md
├── docs/
│   ├── architecture.md
│   ├── data-contracts.md
│   └── roadmap.md
├── modules/
│   ├── real-world-capture/
│   ├── opencv-perception/
│   ├── blender-reconstruction/
│   ├── mujoco-simulation/
│   ├── pipeline-integration/
│   └── validation/
├── shared/
│   └── schemas/
├── tests/
├── CONTRIBUTING.md
├── .gitignore
└── README.md
```

## Integration principle

**Modules communicate through files and documented contracts, not by depending on each other's internal code.**

For example:
1. Capture stores source data and camera metadata in a run-specific input directory.
2. OpenCV reads that package and writes structured observations.
3. Blender consumes the observations and produces versioned geometry/assets.
4. MuJoCo consumes the exported assets and a simulation configuration.
5. Validation evaluates the results and stores metrics.
6. The integration layer runs the stages in order, records each stage's status, and reports failures clearly.

The exact file formats and APIs will be finalized in [the data contracts](docs/data-contracts.md). Do not assume that a module's output is ready for the next stage until its contract and validation checks are in place.

## Getting started

This repository currently contains architecture and collaboration documentation; it does **not** yet contain a runnable end-to-end application.

1. Read [the architecture](docs/architecture.md).
2. Read [the data contracts](docs/data-contracts.md).
3. Open the README inside the module you are contributing to.
4. Follow [CONTRIBUTING.md](CONTRIBUTING.md) to create a feature branch and submit a pull request.

No single Python environment, package manager, Blender version, or MuJoCo version has been mandated yet. Each module must document its actual dependencies before implementation is merged.

## Team working rules

- Keep module code isolated and expose stable inputs and outputs.
- Put shared schemas, coordinate conventions, units, and configuration decisions in `docs/`.
- Never commit API keys, credentials, private source data, generated caches, or machine-specific paths.
- Keep large datasets, model weights, renders, and binary assets out of normal Git history. Use an approved external storage location or Git LFS when needed.
- Include a small reproducible example and tests with each module where practical.
- Merge through pull requests; do not silently change another module's contract.

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) for the staged implementation plan.

## Current limitations

- The pipeline is not yet runnable end to end.
- The module READMEs describe intended responsibilities and handoffs.
- Shared schemas are proposals and must be agreed on before they are treated as stable.
- No performance, reconstruction-accuracy, or simulation-fidelity claims are made at this stage.
