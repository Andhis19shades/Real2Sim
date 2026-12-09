# Real2Sim Roadmap

This is a working roadmap. Update task status through pull requests as code and evidence are delivered.

## Phase 0 — Foundation
- [x] Create repository and modular layout.
- [x] Write initial architecture and handoff documentation.
- [x] Establish contribution workflow.
- [ ] Confirm project scope, team roles, and first end-to-end use case.
- [ ] Agree on coordinate conventions, units, and artifact storage.

## Phase 1 — Minimal vertical slice
- [ ] Select one small, reproducible real-world sample.
- [ ] Create an input package with source metadata.
- [ ] Produce one documented OpenCV perception output.
- [ ] Produce one Blender asset/scene from that output.
- [ ] Load the exported asset in a minimal MuJoCo scene.
- [ ] Record a simulation output.
- [ ] Run one clearly defined real-vs-sim validation.
- [ ] Demonstrate the entire workflow from one command or documented sequence.

## Phase 2 — Robust modules
- [ ] Add validation and error handling to every stage.
- [ ] Add versioned schemas and fixture-based tests.
- [ ] Record tool versions, configs, and artifact hashes.
- [ ] Add run logs and resumable stage execution.
- [ ] Test multiple input samples and edge cases.

## Phase 3 — Unified application
- [ ] Implement a stable orchestrator API.
- [ ] Add pipeline configuration and run status reporting.
- [ ] Add a user-facing interface only after the CLI/API workflow is stable.
- [ ] Package setup instructions for a clean developer machine.

## Phase 4 — Evaluation and demo
- [ ] Define evaluation metrics and baselines.
- [ ] Document known limitations and failure cases.
- [ ] Prepare a reproducible demo dataset and run.
- [ ] Publish setup, architecture, and evaluation documentation.

## Definition of done for a stage

A stage is ready to integrate when it has:
1. A documented input and output contract.
2. A reproducible setup and run instruction.
3. A successful minimal example.
4. Input validation and actionable failure messages.
5. Tests for its core behavior and contract.
6. No committed secrets, private data, or unapproved large binaries.
