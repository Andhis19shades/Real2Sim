# Real2Sim Roadmap

This is a working roadmap. Update task status through pull requests as code and evidence are delivered.

## Phase 0 — Foundation
- [x] Create repository and modular layout.
- [x] Write initial architecture and handoff documentation.
- [x] Establish contribution workflow.
- [x] Confirm project scope and first end-to-end use case.
- [x] Define coordinate conventions, units, and artifact storage.

## Phase 1 — Minimal vertical slice
- [x] Select one small, reproducible real-world sample.
- [x] Create an input package with source metadata.
- [x] Produce documented image quality and feature-preparation outputs.
- [x] Produce one Blender asset/scene from the reconstructed mesh.
- [x] Load the exported asset in a minimal MuJoCo scene.
- [x] Record a simulation output.
- [ ] Run one clearly defined real-vs-sim validation; no ground-truth accuracy claim is made.
- [x] Demonstrate the entire workflow from one command or documented sequence.

## Phase 2 — Robust modules
- [x] Add validation and error handling to every implemented stage.
- [x] Add versioned configurations and fixture-based tests.
- [x] Record tool versions, configs, and artifact hashes.
- [x] Add run logs and job-status reporting.
- [x] Test edge cases and one real end-to-end sample.

## Phase 3 — Unified application
- [x] Implement a local orchestrator API.
- [x] Add pipeline configuration and run status reporting.
- [ ] Add a user-facing interface only after the CLI/API workflow is stable.
- [ ] Package setup instructions for a clean developer machine.

## Phase 4 — Evaluation and demo
- [x] Define reconstruction, dataset, and simulation metrics.
- [x] Document known limitations and failure cases.
- [x] Prepare a reproducible demo dataset and run.
- [x] Document setup, architecture, and evaluation.

## Definition of done for a stage

A stage is ready to integrate when it has:
1. A documented input and output contract.
2. A reproducible setup and run instruction.
3. A successful minimal example.
4. Input validation and actionable failure messages.
5. Tests for its core behavior and contract.
6. No committed secrets, private data, or unapproved large binaries.
