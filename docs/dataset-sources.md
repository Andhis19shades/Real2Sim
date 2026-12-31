# Dataset sources and license notes

## Real-image reconstruction sample

- Dataset: TUM RGB-D Benchmark, `rgbd_dataset_freiburg1_xyz` sequence.
- Official source: <https://cvg.cit.tum.de/data/datasets/rgbd-dataset/download>
- License: CC BY 4.0, as stated by the TUM RGB-D benchmark.
- The helper selects 120 RGB frames spaced across the sequence and stores only those frames plus the documented Freiburg 1 RGB intrinsics. The complete 427 MB archive is kept under ignored `data/sample/downloads/`; the selected sample is also ignored.
- Attribution: J. Sturm, N. Engelhard, F. Endres, W. Burgard and D. Cremers, “A Benchmark for the Evaluation of RGB-D SLAM Systems,” IROS 2012.
- The sample supplies the official Freiburg 1 RGB focal lengths and principal point as a `PINHOLE` calibration. TUM documents that the OpenNI driver applies its factory calibration when undistorting the image stream; the sample therefore does not apply the raw radial coefficients a second time. See the [official camera calibration notes](https://cvg.cit.tum.de/data/datasets/rgbd-dataset/file_formats).

## Banana photos on the front page

- Dataset: [dataset_banana](https://github.com/pierotofy/dataset_banana) by Piero Toffanin, 16 photos.
- License: MIT. The notice is kept in `docs/images/bananas-LICENSE.txt`.
- `docs/images/bananas-stages.jpg` shows one of the photos and three views of the model this project built from them. The photos themselves are not in this repository.
- `docs/video/real2sim-demo.mp4` and `docs/images/demo-preview.gif` show the website building a model from the same 16 photos.
- `docs/images/website-home.jpg` is a screenshot of this project's website. Its background, also seen in the video, is the Dubai clip listed under Website assets.

## Drone mapping example

- Dataset: [Sheffield Cross](https://github.com/pierotofy/drone_dataset_sheffield_cross) by Piero Toffanin, 40 of its 172 photos.
- License: Unlicense (public domain).
- `docs/images/drone-stages.jpg` and `docs/images/drone-cars.jpg` show one of the photos, and `drone-stages.jpg` and `drone-model.jpg` show the model this project built from them. The full photo set is not in this repository.
- The car boxes come from the pre-trained [YOLOv9-t VisDrone preview](https://huggingface.co/ander-alvarez/visdrone-yolo9-preview) model.

## Separate 2D vision experiment

- Dataset: Oxford-IIIT Pet, official train/test split and trimap annotations.
- Official source and license: <https://www.robots.ox.ac.uk/~vgg/data/pets/> (CC BY-SA 4.0).
- Citation: O. M. Parkhi, A. Vedaldi, A. Zisserman and C. V. Jawahar, “Cats and Dogs,” CVPR 2012.
- A deterministic 256/128 subset is used by the default experiment; the resulting split IDs, dataset identifier and model metrics are stored with the checkpoint/report. Selected image/trimap pairs are integrity-checked before training.

## Website assets

- `capture.jpg`, `points.jpg`, `surface.jpg`, `physics.jpg` and `city.jpg` in `frontend/src/assets/scene/` are renders of the project's own 3D scenes.
- Geologica font: SIL Open Font License 1.1, see `frontend/src/assets/geologica-LICENSE.txt`.
- `dubai-night.mp4` is a slowed, looped edit of [Time-lapse of Dubai at night](https://www.pexels.com/video/time-lapse-of-dubai-at-night-11284796/) by SK Movies & Photos on Pexels (video 11284796), and `hero.jpg` is a cropped frame from it. [Pexels licence](https://www.pexels.com/license/): free to use and modify. Do not sell unaltered copies or offer the clip on other stock platforms. Any licence added to this repository does not cover these two files. The site also builds and runs without the video.

## Public showcase

The showcase page serves the banana model and the drone model built from the two photo sets above, and the 40 drone photos with cars marked, in reduced size. It uses the website assets and the demo video listed above. The banana photos' MIT notice is served with it as `banana-photos-LICENSE.txt`.
