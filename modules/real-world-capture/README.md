# Real-world Capture and Ingestion

## Responsibility

Collect and organize the real-world inputs used by a Real2Sim run. Preserve the original source data and create a manifest describing what was captured.

## Planned inputs

- Images or video.
- Camera intrinsics/extrinsics and calibration files, when available.
- Capture metadata such as dimensions, frame rate, timestamp, and device/source.
- Optional depth or other sensor data if supported by the chosen use case.

## Planned outputs

A run-specific input package containing:
- Original source references (do not overwrite originals).
- A capture manifest.
- Calibration references and coordinate metadata.
- Checksums and warnings for missing or inconsistent metadata.

See [the data contracts](../../docs/data-contracts.md).

## Implementation notes

- Never invent physical scale or camera calibration.
- Keep raw and derived data in separate locations.
- Support a small sample fixture for development.
- Make ingestion idempotent where practical: the same input should not create ambiguous duplicate run records.

## Status

Planning only. The first milestone is to agree on one input type and one small approved sample, then implement a reproducible ingestion path.
