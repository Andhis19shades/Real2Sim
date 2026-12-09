# Pipeline Integration

## Responsibility

Provide the single entry point that connects capture, OpenCV, Blender, MuJoCo, and validation into one managed workflow.

The integration layer is the coordinator, not a replacement for each module's core functionality.

## Planned responsibilities

- Load and validate a run configuration.
- Create a unique run directory and manifest.
- Invoke each stage through a documented CLI, API, or service interface.
- Pass artifact paths and run metadata between stages.
- Record stage status, start/end time, logs, and produced artifacts.
- Stop or mark downstream stages as blocked when a required stage fails.
- Support rerunning a stage without losing unrelated artifacts.

## Proposed interface

The exact language and command are not fixed yet. The first implementation should favor a simple CLI/API over a complex UI. A future interface can call the same stable orchestrator.

Conceptual flow:

```text
real2sim run --config configs/example.yaml
  -> capture
  -> perception
  -> reconstruction
  -> simulation
  -> validation
  -> run summary
```

This is illustrative, not an existing command.

## Acceptance checks

- One configuration describes a complete run.
- Each stage receives explicit inputs and outputs.
- Stage results and logs are persisted.
- A failed stage is reported with an actionable message.
- A run can be reproduced from recorded inputs, versions, and configuration.
- Integration tests use small fixtures rather than requiring large private datasets.

## Status

Planning only. Implement after the first minimal vertical slice has stable module contracts.
