# OpenCV Perception

## Responsibility

Process real-world image/video data and create structured observations that can guide 3D reconstruction.

## Candidate capabilities

- Video decoding and frame extraction.
- Image pre-processing and camera calibration handling.
- Feature extraction and image-space measurements.
- Object detection or segmentation, depending on the selected use case.
- Tracking observations across frames where required.
- Export of structured detections, masks, measurements, and source-frame references.

These are candidate capabilities, not claims that they are already implemented.

## Inputs

- Capture package and manifest.
- Source media.
- Camera calibration and metadata when available.
- Per-run processing configuration.

## Outputs

- Machine-readable perception manifest.
- Observation records with source-frame IDs.
- Masks/keypoints/measurements as separate artifacts when applicable.
- Coordinate-space labels, units, confidence values when provided, and warnings.

## Boundary with Blender

OpenCV should not write directly into private Blender scene state. It should export documented observations and measurements. Blender reconstruction consumes those artifacts and decides how to turn them into geometry.

## Acceptance checks

- Every observation references a source frame.
- Pixel coordinates are explicitly labelled as pixels.
- Metric coordinates are emitted only when a valid calibration/scale path exists.
- Output is deterministic for a fixed input and configuration where the algorithms permit it.
- Invalid media and missing calibration produce clear warnings or errors.

## Status

Planning only. Start with a small sample and a single end-to-end perception output before adding advanced detection or tracking.
