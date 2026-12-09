# Real2Sim System Architecture

## 1. Objective

Build one reproducible workflow that transforms real-world observations into a simulation-ready scene and evaluates how well the simulation represents the reference.

The project is organized as independent modules connected by versioned artifacts. OpenCV, Blender, and MuJoCo are the planned core tools for perception, 3D reconstruction, and physics simulation respectively. The integration layer coordinates them; it should not duplicate their domain logic.

## 2. High-level architecture

```mermaid
flowchart TD
    subgraph INPUT["1. Real-world input"]
      A["Camera / video / images"]
      B["Calibration and metadata"]
    end
    subgraph PERCEPTION["2. Perception — OpenCV"]
      C["Pre-processing"]
      D["Detection / segmentation / measurements"]
      E["Structured observations"]
    end
    subgraph RECON["3. Reconstruction — Blender"]
      F["Geometry and asset preparation"]
      G["Scene assembly"]
      H["Simulation-ready asset exports"]
    end
    subgraph SIM["4. Simulation — MuJoCo"]
      I["Scene and physics configuration"]
      J["Simulation runs"]
      K["State / contact / sensor outputs"]
    end
    subgraph EVAL["5. Validation"]
      L["Real-vs-sim comparison"]
      M["Metrics and reports"]
    end
    N["6. Pipeline orchestrator / unified application"]

    A --> C
    B --> C
    C --> D --> E --> F --> G --> H --> I --> J --> K --> L --> M
    N -. "starts, monitors, records" .-> C
    N -. "starts, monitors, records" .-> F
    N -. "starts, monitors, records" .-> I
    N -. "collects artifacts and status" .-> M
```

## 3. Stage responsibilities

### 3.1 Real-world capture and ingestion

Accept source material without modifying the original. Create a run record containing:
- A unique run identifier.
- Source file references and checksums.
- Capture timestamp when available.
- Camera calibration and coordinate metadata when available.
- Basic provenance: device/source, frame rate, image dimensions, and any known measurement scale.

The module must distinguish missing metadata from default values. It must never fabricate calibration or physical scale.

### 3.2 OpenCV perception

Responsible for image/video processing and extracting observations needed downstream. Candidate tasks include frame extraction, image normalization, feature extraction, object detection or segmentation, and 2D measurements.

The module should output structured results with source-frame references, confidence where applicable, image dimensions, and coordinate definitions. It should not silently interpret pixel measurements as physical dimensions without calibration.

### 3.3 Blender reconstruction

Responsible for turning observations and available geometry into useful 3D assets and scene structure. This can include mesh creation/import, cleanup, alignment, material assignment, scene organization, and export.

Every exported asset should include a manifest recording its file path, scale, coordinate frame, units, source run, and any transformations applied. Preserve a native working scene where practical, but do not make downstream modules depend on Blender's internal scene state.

### 3.4 MuJoCo simulation

Responsible for loading simulation assets, defining bodies and physical properties, configuring actuators/sensors when needed, running experiments, and recording results.

Simulation parameters must be explicit and version-controlled. Separate geometry from physical parameters so that changing mass, friction, or constraints does not require rebuilding perception outputs.

### 3.5 Validation

Compare simulation outputs against the corresponding real-world reference. Every metric must identify:
- The reference and simulation run IDs.
- The comparison method and units.
- The data interval or frames used.
- Missing or excluded observations.
- The metric definition and interpretation.

Do not report a score without its definition and known limitations.

### 3.6 Pipeline integration

The orchestrator owns workflow state, configuration loading, stage ordering, artifact paths, run logs, and error reporting. It should call each module through a documented interface (CLI, Python API, or service) rather than importing private implementation details.

A failed stage must stop or mark dependent stages as blocked. The orchestrator must preserve logs and intermediate outputs to make failures reproducible.

## 4. Cross-module design rules

1. **Artifact-first integration:** Each stage reads declared inputs and writes declared outputs.
2. **No hidden paths:** Resolve paths from a run directory or configuration, not developer-specific absolute paths.
3. **Explicit transforms:** Every coordinate transform must name its source frame, destination frame, and convention.
4. **Units are metadata:** Never infer meters from arbitrary mesh dimensions or pixels.
5. **Reproducibility:** Record tool versions, configuration, input hashes, and output hashes per run.
6. **Loose coupling:** A module can be developed and tested with a documented sample artifact without running the entire pipeline.
7. **Fail visibly:** Invalid or missing inputs should produce actionable errors, not silent fallback values.

## 5. Proposed run directory

The exact storage backend can change, but each pipeline run should have a predictable logical layout:

```text
runs/
└── <run-id>/
    ├── manifest.json
    ├── input/
    ├── perception/
    ├── reconstruction/
    ├── simulation/
    ├── validation/
    └── logs/
```

Generated runs and source datasets should normally be stored outside Git. Commit only small, redistributable fixtures that are explicitly approved.

## 6. Decisions still to finalize

- Source capture hardware and supported input types.
- Whether depth data, multiple cameras, or only RGB inputs are in the first milestone.
- Detection/segmentation method and model ownership.
- Reconstruction strategy and which geometry is inferred versus manually authored.
- Blender and MuJoCo versions supported by the team.
- Canonical coordinate conventions and physical units.
- Artifact formats and versioned schemas.
- Orchestrator interface (CLI first, desktop/web UI later, or another approach).
- Dataset storage and Git LFS policy.

Record each finalized choice and its rationale in a short architecture decision record under `docs/decisions/`.
