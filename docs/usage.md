# Setup and usage

Installation, commands, API, outputs and detailed behaviour. For what the project does and what was measured, see the [front page](../README.md).

## Current implementation and limitations

- CPU PyCOLMAP runs SIFT feature extraction, exhaustive matching and incremental SfM. Camera intrinsics and extrinsics, registration rate and point reprojection errors are recorded.
- Photos that do not name their camera, such as video frames, get a separate lens each. When that leaves almost no 3D points or very different lenses, the run measures one shared lens and places the photos again. If that does not help, the run stops with a reason, or warns that the camera positions are uncertain.
- Open3D filters the sparse or dense reconstructed cloud and builds a Poisson mesh from at most 12,000 deterministic farthest-point samples (60,000 for a dense cloud). The full processed cloud remains available. Photogrammetric points do not guarantee complete surface coverage, so the mesh is reported as a rough envelope.
- An optional `camera_calibration.json` provides known camera intrinsics. Metric scale requires both `known_distance_m` and two 3D reference points expressed in SfM coordinates. Otherwise the output is normalized and marked uncalibrated.
- Blender runs headlessly and saves a `.blend` project and OBJ. CoACD creates convex collision pieces. The generated MJCF is loaded by MuJoCo and tested with a dynamic probe.
- The default PyCOLMAP wheel is CPU-only, so its CUDA/HIP Patch-Match Stereo path is unavailable on this Mac. An optional CPU OpenMVS path imports the COLMAP sparse model and runs multi-view stereo when `InterfaceCOLMAP` and `DensifyPointCloud` are installed. Photos with lens distortion are undistorted before OpenMVS reads them. Dense reconstruction is on by default; when OpenMVS is missing, memory is short or the step fails, the run continues with the sparse points and shows a warning. Sparse points are never labeled dense.
- When the camera poses show that the photos circle one object, the cloud, mesh and collision geometry are cropped to that object with a margin, growing the crop until everything that stands on the ground and connects to the middle fits. The full cloud is kept in `pointcloud/`. When the evidence is weak, the whole scene is reconstructed and the run shows a warning.
- The ground is the largest plane that has the cameras above it and does not contradict the direction they were held in, so a screen or wall is not mistaken for it.
- For dense runs, the photos are projected onto the mesh (`mesh/textured_mesh.ply` and `mesh/texture.jpg`), and the website shows that by default. If texturing fails, the run continues with vertex colours and a warning. Surfaces no photo measured stay open; the back of a one-sided surface is drawn plain. Surfaces that several photos see only from behind are wrong matches, so they are left out of the textured mesh (they remain in `raw_mesh.ply` and in the collision geometry).
- The backend does not infer ground truth, metric accuracy, or realistic collision geometry from successful file generation. Read per-run reports and warnings.
- The separate labeled-data vision experiment lives in `backend/vision_experiment/` and is not on the primary reconstruction path.

## Install on Apple Silicon macOS

Python 3.13, FFmpeg, Blender, and Homebrew are used on the development machine. The pinned PyCOLMAP and Open3D wheels are CPU compatible.

```bash
brew install ffmpeg libusb
brew install --cask blender
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install --upgrade pip
backend/.venv/bin/python -m pip install -r backend/requirements.txt
```

Open3D’s macOS wheel links to Homebrew `libusb`. The pinned NumPy 2.2.6 satisfies both OpenCV and Open3D. Blender is found on `PATH` or in the standard macOS application directories.

## Process images or video

```bash
backend/.venv/bin/python -m backend.cli process --input path/to/images
backend/.venv/bin/python -m backend.cli process --input path/to/capture.zip
backend/.venv/bin/python -m backend.cli process --input path/to/capture.mp4 \
  --config backend/configs/default.json
```

A video is split into equal time slots, about one per second with at least 40 for short clips and at most 120 across the whole video, and the sharpest frame of each slot is used. Supported image formats are JPG/JPEG, PNG and TIFF. A directory or ZIP can contain images and optional `camera_calibration.json`.

Example calibration file for a COLMAP `PINHOLE` model:

```json
{
  "camera_model": "PINHOLE",
  "image_width": 1920,
  "image_height": 1080,
  "params": [1400.0, 1400.0, 960.0, 540.0]
}
```

For metric scale, supply a distance and two XYZ points in reconstructed SfM coordinates:

```bash
backend/.venv/bin/python -m backend.cli process --input data/sample/my-capture \
  --known-distance-m 5.0 --scale-reference-points X1 Y1 Z1 X2 Y2 Z2
```

Supplying only a distance is insufficient to determine which reconstructed points it refers to; that run remains normalized and uncalibrated.

On the website, use **Set real size** below a finished model instead: mark the two ends of something you measured and type its length. The backend then writes `real_scale/` in that run with the size, a MuJoCo scene in metres, a physics check in newtons and `model_in_metres.obj`. The reconstruction's own files stay as they were, and **Remove size** deletes only that folder. The scanned scene is fixed in place in the simulation, and its own weight is not estimated; only the 250 g test ball moves.

## Reproduce the banana result

The pictures and the first row of results on the [front page](../README.md) come from 16 photos published by Piero Toffanin under the MIT licence. Use the `images` folder only: the `banana.png` beside it is a picture of someone else's 3D model, not a photo.

```bash
git clone --depth 1 https://github.com/pierotofy/dataset_banana data/sample/dataset_banana
backend/.venv/bin/python -m backend.cli process --input data/sample/dataset_banana/images
```

Dense points and photo texture need [OpenMVS](#optional-dense-reconstruction-with-openmvs). Counts vary slightly between runs and machines.

## Reproducible sample run

The sample uses the real TUM RGB-D `fr1/xyz` RGB stream (CC BY 4.0). It is a small indoor handheld camera sequence, not drone imagery. The helper downloads the official 427 MB archive, selects 120 evenly spaced frames for sufficient temporal overlap, and writes the official RGB focal lengths and principal point using a pinhole model. TUM documents that OpenNI applies the factory calibration while undistorting the image stream, so raw distortion coefficients are not applied twice.

```bash
backend/.venv/bin/python backend/scripts/prepare_tum_sample.py
backend/.venv/bin/python -m backend.cli process --input data/sample/tum-fr1-xyz
```

Data is stored outside Git under ignored `data/sample/`. Sources and attribution are listed in [Dataset sources](dataset-sources.md).

The recorded dense TUM run, made with earlier and lighter dense settings than the current default, registered all 105 unique images, produced 34,525 OpenMVS points and a mesh with 32,086 vertices and 63,245 faces, and completed 500 MuJoCo steps in 82.44 seconds. It used normalized, uncalibrated scale; those observations do not establish reconstruction accuracy. The full metrics and failure analysis are in [the implementation audit](implementation-audit.md).

## API

```bash
backend/.venv/bin/python -m backend.cli serve --host 127.0.0.1 --port 8000
```

- `GET /api/health`
- `POST /api/jobs` (multipart `files` field; accepts images, ZIP or video)
- `POST /api/jobs/{job_id}/run` (optional JSON pipeline config; without one, a restart reuses the job's earlier settings)
- `GET /api/jobs/{job_id}`
- `PUT /api/runs/{run_id}/real-scale` (`points`: two XYZ points on the finished model, `distance_m`) and `DELETE` to remove it
- `GET /api/jobs/{job_id}/logs`
- `GET /api/jobs/{job_id}/artifacts`
- `GET /api/jobs/{job_id}/artifacts/{path}`
- `POST /api/jobs/{job_id}/simulate`
- `GET /api/dashboard`, `GET /api/config/default`, `GET /api/runs/{run_id}`, and run artifact/log routes for dashboard inspection.
- `POST /api/runs/{run_id}/simulate` to write a separate validation report, plus in-memory live MuJoCo session routes under `/api/runs/{run_id}/simulation/live/`.
- `GET /api/experiments/drone-inference/latest` and `POST /api/experiments/drone-inference` for the existing checkpoint's inference workflow.

The API stores jobs and artifacts locally in SQLite and `data/outputs/{job_id}/`. It does not expose arbitrary filesystem paths. Dashboard discovery reads existing run manifests; it does not create project records. Live simulation state stays in memory and does not overwrite saved validation reports.

If the backend stops while a run is queued or in progress, the next start marks that run `interrupted`. **Restart run** on the Runs & reports page starts it again from the uploaded files, from the first step. Only one backend works on an outputs folder at a time: a second one keeps new runs waiting until the first has finished.

## Dashboard frontend

The React dashboard is in `frontend/`. It reads actual backend manifests and artifacts, shows dependency probes, and provides upload, inference, run inspection, and live MuJoCo controls. Run the API and frontend in separate terminals:

```bash
# Terminal 1
backend/.venv/bin/python -m backend.cli serve --host 127.0.0.1 --port 8000

# Terminal 2
cd frontend
npm ci
npm run dev
```

Open the local Vite URL printed by `npm run dev`. The frontend proxies `/api` to `127.0.0.1:8000`. To create a production bundle, run `npm run build` in `frontend/`; Vite writes it to `frontend/dist/`.

## Outputs

Each run keeps source inputs, sampled video frames, processed images, the COLMAP database and sparse model, reports, normalized cloud, raw and cleaned mesh, Blender project, convex collision assets, MJCF, logs and manifest. Important reports are:

- `reports/input_report.json`: integrity, dimensions, EXIF, blur, duplicate and annotation checks.
- `reconstruction/reconstruction_report.json`: camera models/poses, registration statistics and reprojection errors.
- `pointcloud/pointcloud_report.json`, `mesh/mesh_report.json`, `blender/blender_report.json`, and `blender/collision/collision_report.json`.
- `reports/simulation_report.json`: MuJoCo model load time, physics steps, finite state and probe contacts.
- `manifest.json`: configuration, input ID, versions, stage timing and sampled process-tree peak RSS, metrics, warnings, errors and relative artifacts.
- `reports/summary.md`: human-readable run summary, including failed stage and reasons for unsuccessful runs. Process-tree RSS is sampled every 100 ms, so shorter peaks can be missed.

To rerun the MuJoCo validation stage without reconstructing images:

```bash
backend/.venv/bin/python -m backend.cli simulate JOB_ID --steps 500
```

## Optional dense reconstruction with OpenMVS

The default config turns dense reconstruction on and uses the binaries in `data/tooling/openmvs/bin` when they are present. Otherwise install the [OpenMVS release](https://github.com/cdcseacave/openMVS/releases) for your platform, then put `InterfaceCOLMAP` and `DensifyPointCloud` on `PATH` or set `openmvs_bin_dir` to the directory containing them. The `dense_*` settings in `backend/configs/default.json` bound image resolution, iterations, view count, threads and the free memory required for CPU runs. Override them in a versioned copy of that JSON, for example for a lighter run:

```json
{
  "dense_reconstruction": true,
  "openmvs_bin_dir": "/path/to/OpenMVS/bin",
  "dense_resolution_level": 1,
  "dense_min_resolution": 320,
  "dense_max_resolution": 640,
  "dense_iterations": 2,
  "dense_geometric_iterations": 0,
  "dense_number_views": 5,
  "dense_number_views_fuse": 2,
  "openmvs_max_threads": 8
}
```

The report records whether dense MVS ran, which engine ran it, its point count, duration and resource measurements. A missing executable, too little free memory or an execution error is recorded as a skipped stage with a reason, and the run continues with the sparse cloud.

## Optional realistic view with Gaussian splats

A finished model on the website has a **Realistic** view. It shows the scene as Gaussian splats: many small, soft, see-through blobs of colour, adjusted until they match the photos. Edges, texture and fine detail usually look closer to the photos than the mesh does.

Splats are for looking at. They have no solid surface, so the physics, the collision shapes and **Set real size** keep using the mesh. Places no photo saw stay blurry or empty, and the view looks best near the positions the photos were taken from. The viewer therefore opens at one of those positions and turns only a little when all photos were taken from one side, as in a straight drone flight.

It needs [Brush](https://github.com/ArthurBrussee/brush/releases/tag/v0.3.0) (Apache 2.0), which trains on Apple, AMD, Intel and NVIDIA graphics chips. Put `brush_app` in `data/tooling/brush/`, on `PATH`, or set `REAL2SIM_BRUSH` to its path. Then open a model, choose **Realistic** and press **Make realistic view**. It waits behind any running reconstruction, so only one heavy job runs at a time. On a MacBook Air (M4, 16 GB) it took 4 minutes for 16 banana photos, 6 minutes for 22 video frames of Dubai, 8 minutes for 44 car photos and 10 minutes for 40 drone photos.

The backend reuses the run's camera positions and straightened photos, and starts from up to 80,000 of its dense points. On the 16 banana photos, with every eighth photo kept out of training, starting from dense points instead of the sparse ones raised the structural similarity (SSIM) on the kept-out photos from 0.60 to 0.70 after 1,500 steps, and PSNR from 20.8 to 21.2 dB. That was one test on one scene.

Everything is written to `splats/` in the run: `scene.ply`, which other splat viewers can open, and `splats.json` with the counts and time. The reconstruction's own files are not changed, and a failed try keeps the earlier result.

## Separate CV experiment

```bash
backend/.venv/bin/python -m pip install -r backend/requirements-vision.txt
backend/.venv/bin/python -m backend.vision_experiment.experiment train-evaluate
```

This downloads the licensed Oxford-IIIT Pet data (about 800 MB), trains a small U-Net from scratch on a deterministic subset, and writes actual detection/segmentation evaluation results and a versioned checkpoint to ignored `data/experiments/oxford-pet/`. Details and limitations are in `backend/vision_experiment/README.md`.

## Tests

```bash
backend/.venv/bin/python -m pip install -r backend/requirements-vision.txt 'pytest==9.0.2' 'httpx==0.28.1'
backend/.venv/bin/python -m pytest
```

The tests cover image and archive validation, annotation validation, scale transforms, ground-alignment numerics, collision assets, MJCF resolution and a headless MuJoCo physics step. Run the sample command above for a real image-to-MuJoCo integration check.

## Public showcase

`frontend/showcase.html` is a static version of the website with two finished models and no backend, so any web host can serve it. Uploads and live physics are not in it. The first command copies only the needed files from two finished runs into the ignored `data/showcase` folder, without local file paths. Realistic views are included for runs that have one. The second builds the page into `frontend/dist-showcase`.

```bash
backend/.venv/bin/python backend/scripts/export_showcase.py --runs data/outputs --out data/showcase --drone RUN_ID --bananas RUN_ID
cd frontend && npm run build:showcase
```

### Show my area

The button asks for the visitor's location and builds the 700 m around it in the browser (`frontend/src/area`). It is not a reconstruction, and the page says so. Nothing is stored, but these services receive the area they are asked for:

- Buildings and roads: [Overture Maps](https://docs.overturemaps.org/) tiles, ODbL. The newest release is looked up each time, because old ones are deleted. A floor count is taken as 3 m per floor.
- Missing building heights: [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/), 2023, CC BY 4.0, for South and South-East Asia, Africa and Latin America. Only the needed part of each file is read. In parts of five Indian cities it covered 97% of buildings. For 301 buildings there that also had a mapped height or floor count, the median difference was about 3 m. Buildings with neither are drawn at 6 m in grey.
- Ground height: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles), averaged over about 60 m so that roofs and trees do not show as lumps.
- Satellite picture: [EOxCloudless 2024](https://cloudless.eox.at/license-non-commercial), about 10 m per pixel, for non-commercial use, with the mapped roads drawn on it.

For a sharp picture, put `VITE_ARCGIS_KEY=...` in the ignored file `frontend/.env.local` before building. The page then uses Esri World Imagery. The key is visible in the built page, so limit it to basemaps and to the site's address in the ArcGIS account, and leave pay-as-you-go off. When tested on 1 January 2027, the picture service itself answered other addresses too, so the free monthly limit is the real cap. One view loads about 200 to 250 tiles.
