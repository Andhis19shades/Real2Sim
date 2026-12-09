# Testing Strategy

Tests should exist at three levels:

## 1. Module tests

Test a module independently with small fixtures. Avoid requiring the full pipeline or large private datasets.

Examples:
- Capture: manifest creation and metadata validation.
- OpenCV: frame extraction and coordinate labeling.
- Blender: asset export and manifest consistency.
- MuJoCo: scene load and deterministic short run.
- Validation: metric calculations on known reference values.

## 2. Contract tests

Check that each module's outputs satisfy the shared schema and that downstream modules reject invalid inputs with useful errors.

## 3. Integration tests

Exercise the workflow across module boundaries using a tiny approved fixture. Confirm that:
- Artifacts are written to the expected run directory.
- Paths and references remain valid.
- Stage status and logs are recorded.
- A failed stage prevents dependent stages from running incorrectly.

## Test data

Do not commit private or large source datasets. Keep fixtures small, redistributable, and documented. Store large test assets outside Git or through the agreed large-file mechanism.
