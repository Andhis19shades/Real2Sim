# Implementation audit

## Starting point

`Andhis19shades/Real2Sim` was an architecture and contracts scaffold. Its module directories contained READMEs, without a Python application, dependency declarations, API, CLI, or automated tests. The project made no reconstruction or simulation accuracy claims.

## Development environment

- Apple Silicon Mac, Python 3.13.5, 16 GB physical RAM.
- PyCOLMAP 3.13.0 is CPU-only; Open3D 0.20.0, MuJoCo 4.1.0, CoACD 1.0.14, Blender 5.3.1, FFmpeg and FFprobe are installed.
- OpenMVS 2.4.0 Apple Silicon binaries were tested locally. They are not bundled with the repository. Dense processing is optional and requires `InterfaceCOLMAP` and `DensifyPointCloud`.
- PyTorch 2.13.0 MPS is available for the separate vision experiment.

## Real reconstruction demonstration

The recorded run `tum-fr1-xyz-120-dense-final` uses the TUM RGB-D `fr1/xyz` handheld RGB sequence. It is not drone footage. Input validation examined 120 sampled frames and retained 105 after integrity and near-duplicate checks.

- PyCOLMAP registered 105/105 images and reconstructed 12,383 sparse points. Mean reprojection fit error was 0.9677 pixels. It is a reconstruction fit statistic, not a ground-truth accuracy measurement.
- OpenMVS CPU multi-view stereo completed in 17.42 seconds and produced 34,525 dense points. The run used OpenMVS 2.4.0 with image resolution bounded to 320–640 pixels, two iterations, and five source views.
- Open3D retained the full processed cloud (33,732 points) and used a deterministic farthest-point subset capped at 12,000 points for Poisson meshing. The rough mesh contains 32,086 vertices and 63,245 faces.
- Blender 5.3.1 processed and exported the mesh. CoACD produced 32 convex collision components. MuJoCo loaded the generated model in 0.0049 seconds, advanced 500 finite steps and reported probe contact during 290 steps.
- The 82.44-second run sampled a 898.5 MB process-tree RSS peak. Output scale is normalized and explicitly uncalibrated. No real-versus-sim accuracy or metric-scale claim is made.

### Failure analysis

An early OpenMVS run produced a dense cloud, then Open3D's native Poisson solver aborted on the larger input. Re-estimating normals alone was not stable across repeated reconstructions. Capping the mesh input at 12,000 deterministic farthest-point samples made the dense run complete while retaining the full processed cloud as an output. The cap and Poisson parameters are recorded in the run configuration and mesh report.

## Separate labeled-data experiment

The independent `TinyUNet-1.0` experiment was trained from scratch on 256 Oxford-IIIT Pet images and evaluated on 128 held-out official-split images. It ran for ten epochs on MPS in 15.16 seconds and has 386,497 parameters.

- Detection from mask-derived boxes: precision 0.677, recall 0.677 at IoU 0.50; mAP 0.602 at IoU 0.50 and 0.208 averaged over IoU 0.50–0.95.
- Segmentation: mean IoU 0.476 and mean Dice 0.618 over 128 images.
- Evaluation measured 1.56 ms mean per-image model latency on MPS. The checkpoint and report store the split IDs, data-set ID, configuration hash, versions, training history and checkpoint hash.
- All 384 selected image/trimap pairs passed structural validation with no exact duplicates. One supplied trimap (`Persian_259`) has no foreground label. It is retained in segmentation metrics and excluded from object-box metrics, with the warning recorded.
- The subset and ten-epoch run are a bounded experiment, not a production benchmark. The dataset is not breed-stratified after deterministic subsetting, and one semantic mask can merge touching pets.

## Verification

- `backend/.venv/bin/python -m pytest backend/tests -q`: 13 passed.
- `python -m pip check`: no broken requirements.
- `compileall` and `git diff --check`: passed.
- The local API health endpoint returned HTTP 200 with the required dependencies available.
- A held-out Oxford Pet image was run through checkpoint inference on MPS; the command returned a binary mask and XYXY pixel box.

## Remaining evaluation limit

There is no ground-truth 3D model or measured scale for the TUM demonstration. The run therefore reports registration, reprojection fit, reconstruction counts, mesh counts, timings, process-tree memory, and simulation stability without claiming reconstruction accuracy.
