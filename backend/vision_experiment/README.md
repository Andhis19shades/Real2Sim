# Bounded detection and segmentation experiment

This experiment is separate from the Real2Sim reconstruction path. It uses a small binary `TinyUNet` trained from scratch to segment pet foreground in the Oxford-IIIT Pet data. Connected components on the predicted foreground mask produce one bounding box per image for a bounded object-detection evaluation.

The source dataset contains 37 breeds, trimap masks and head boxes. The experiment uses the official train/test files and deterministic SHA-256 ordering to select 256 training and 128 evaluation samples. Before training, it verifies each selected JPEG and paired PNG trimap, dimensions, label values, split overlap and exact duplicate content. It reports detection precision, recall and mAP at IoU 0.50:0.95, foreground IoU and Dice, per-image inference latency, training time, device, checkpoint version, config, split IDs and loss history. Detection boxes are derived from the labelled foreground masks. Metrics are written only after the actual run.

The upstream Oxford page identifies the dataset license as CC BY-SA 4.0 and supplies images and annotations under the same terms. Cite Parkhi et al., “Cats and Dogs,” CVPR 2012. The images are not committed to Git; the downloader stores them in ignored `data/experiments/datasets/`.

## Run

```bash
backend/.venv/bin/python -m pip install -r backend/requirements-vision.txt
backend/.venv/bin/python -m backend.vision_experiment.experiment train-evaluate
```

The default config is `config.json`: 128×128 inputs, 256 training images, 128 evaluation images and ten epochs. On Apple Silicon, `auto` selects MPS when available. Set `--device cpu` to force CPU. The first run downloads the official image and annotation archives (about 800 MB) and extracts the dataset. Output is written to `data/experiments/oxford-pet/`, including `dataset_validation_report.json`, `experiment_report.json`, and a human-readable `experiment_summary.md`.

## Inference

```bash
backend/.venv/bin/python -m backend.vision_experiment.experiment infer \
  --checkpoint data/experiments/oxford-pet/tiny_unet_oxford_pet.pt \
  --image path/to/image.jpg
```

The inference command returns a binary mask and an XYXY pixel box. The checkpoint contains the model state, config, train/evaluation IDs, seed and dataset license.

The latest recorded 10-epoch run measured precision and recall of 0.677 at IoU 0.50, mAP 0.602 at IoU 0.50, mean IoU 0.476, and mean Dice 0.618 on the deterministic 128-image evaluation subset. The saved report also records mAP 0.208 averaged over IoU 0.50–0.95, MPS latency and the trimap warning described below.

## Limits

- The result is a small from-scratch experiment, not a production detector or a claim of state-of-the-art performance.
- The model predicts one semantic pet mask, so touching animals may merge. The detection adapter emits one largest-component box per image.
- The Oxford masks are trimaps. The experiment treats trimap label 1 as foreground and excludes the uncertain boundary by treating labels 2 and 3 as background.
- An annotation with no label-1 pixels is retained and reported as a validation warning. That image remains in segmentation metrics; the detection adapter excludes it from box metrics because the mask provides no positive object box.
- The standard split is not stratified by breed after subsetting; reported numbers describe only the saved deterministic subset.
- The model is trained from scratch. No downloaded model weights are counted as training.
