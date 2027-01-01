# Real2Sim

**Turn overlapping photos or a short video into a textured 3D model that is ready for physics simulation.**

Real2Sim works out where each photo was taken, measures millions of 3D points, builds a textured mesh, and creates collision shapes so objects can land on it in MuJoCo. It runs on a laptop without an NVIDIA GPU, from a website or one command, and records timings, memory use, warnings and failures for every run.

**[Open the live site](https://andhis19shades.github.io/Real2Sim/)** to turn two finished models around in your browser, as a mesh or as a realistic view. Uploads and live physics need the app on your own computer.

[![Preview of the demo: the banana model turning, its collision shapes, and a test ball dropping onto it](docs/images/demo-preview.gif)](https://cdn.jsdelivr.net/gh/Andhis19shades/Real2Sim@6885d43/docs/video/real2sim-demo.mp4)

**[Watch the 84-second demo](https://cdn.jsdelivr.net/gh/Andhis19shades/Real2Sim@6885d43/docs/video/real2sim-demo.mp4)** (no sound): the home page animation, upload, a real 3-minute build sped up, the finished model, and the physics. It is a fresh run, so its figures differ slightly from the table below.

![Four stages of one run: a photo of bananas on a carpet, the dense point cloud, the textured mesh, and the coloured collision shapes](docs/images/bananas-stages.jpg)

<sub>Made by this pipeline from 16 photos by [Piero Toffanin](https://github.com/pierotofy/dataset_banana) (MIT).</sub>

## Drone mapping

![Three pictures: one drone photo of a neighbourhood, the 3D model built from 40 such photos, and the car park with a box around each marked car](docs/images/drone-stages.jpg)

40 drone photos of a neighbourhood became one 3D model, with all 40 placed. A pre-trained YOLO model, which I did not train, then marked cars in the same photos.

An earlier drone test had placed only 26 of 40 photos. The pipeline was losing the camera details stored in each photo, and fixing that raised it to 30. Most of the other 10 overlap too little with their neighbours. **[What worked, what failed and why](docs/drone-mapping-example.md)**

<sub>Photos: [Sheffield Cross](https://github.com/pierotofy/drone_dataset_sheffield_cross) by Piero Toffanin (public domain).</sub>

## Results

Measured on an Apple Silicon Mac with 16 GB of memory, using the CPU for reconstruction.

| Input | Photos placed | Fit error (mean) | Dense points | Mesh faces | Time | Peak memory |
|---|---|---|---|---|---|---|
| [Bananas](docs/results/bananas.json), 16 photos | 15 of 16 | 0.50 px | 2,075,498 | 255,215 | 2 min 41 s | 4.4 GB |
| [Desk, TUM fr1/xyz](docs/results/tum-fr1-xyz.json), 120 video frames | 105 of 105 kept\* | 0.97 px | 34,525 | 63,245 | 1 min 22 s | 0.9 GB |
| [Neighbourhood by drone](docs/results/sheffield-cross.json), 40 photos | 40 of 40 | 0.90 px | 6,320,870 | 349,868 | 10 min 36 s | 5.0 GB |
| [Woodland from the air](docs/results/aerial-forest.json), 40 photos | 26 of 40 | 0.91 px | 422,171 | 54,766 | 3 min 0 s | 5.2 GB |

\* 15 near-duplicate frames were removed first. This run used earlier, lighter settings, so its point count and time are not comparable with the others.

All four models loaded in MuJoCo and completed 500 physics steps with a test ball touching the model.

**What these numbers do not show:** fit error says how well the matched points agree with the photos, not how accurate the model is in the real world. Only the drone model has been checked against survey points: after fitting it to 5 of them, the typical horizontal difference was 0.47 m. The woodland run is the weakest result: 14 of its 40 photos could not be placed. It was made before the camera fix described above.

## How it works

| Step | What happens | Tools |
|---|---|---|
| 1. Check the input | Finds broken, blurry and near-duplicate images, and picks the sharpest video frames | OpenCV, FFmpeg |
| 2. Find the cameras | Matches photos and solves camera positions and lens values (structure from motion) | COLMAP |
| 3. Measure the surface | Compares overlapping photos to get dense 3D points (multi-view stereo) | OpenMVS |
| 4. Build the mesh | Cleans the points, finds the ground, crops to the object, and wraps a surface | Open3D |
| 5. Add the photos | Projects the original photos onto the mesh | NumPy, OpenCV |
| 6. Prepare for physics | Exports the mesh and splits it into convex collision shapes | Blender, CoACD |
| 7. Test the physics | Drops a test ball and checks the simulation stays stable | MuJoCo |

If dense reconstruction is unavailable or fails, the run continues with the sparse points and says so.

A finished run can also get a **realistic view** made of Gaussian splats, trained from its photos with [Brush](https://github.com/ArthurBrussee/brush). Splats are only for looking at; physics and measuring use the mesh. [How it works](docs/usage.md#optional-realistic-view-with-gaussian-splats)

## The website

![The Real2Sim website home page, with a city at night behind the headline "Turn photos into places you can simulate"](docs/images/website-home.jpg)

A React and Three.js site on top of a FastAPI backend. Upload photos or video, orbit the finished model, switch between mesh, realistic view, points, collision shapes and cameras, run the physics live, and download every report. <sub>Background footage: [SK Movies & Photos on Pexels](https://www.pexels.com/video/time-lapse-of-dubai-at-night-11284796/).</sub>

## Detection and segmentation

These experiments are separate from the 3D pipeline.

- **Trained from scratch:** a small U-Net (386,497 parameters) on 256 Oxford-IIIT Pet images, tested on 128 others. It reached 0.68 precision and recall and 0.60 mAP at IoU 0.50, and 0.48 mean mask IoU. This is a small learning experiment, not a competitive model. [Full report](docs/results/oxford-pet.json)
- **Drone images:** the website can detect vehicles and people in one aerial image with an existing YOLOv9-t model, and a separate command marks vehicles in all photos of a finished run. I did not train that model, and its accuracy has not been measured against labels here.

## A failure and its fix: the laptop that fell over

**Problem:** a scan of an open laptop came out lying on its back. The code took the largest flat surface as the ground, and that surface was the screen.

**Fix:** a surface now counts as ground only if the cameras are above it and it does not contradict the way they were held. Otherwise the next largest surface is tried.

The code is in [`geometry.py`](backend/real2sim/geometry.py). More failure notes are in the [implementation audit](docs/implementation-audit.md).

## Known limits

- Models have no real-world size until you give one measured distance and mark its two ends on the model (**Set real size** on the website).
- Shiny, transparent and plain surfaces leave holes. Areas no photo saw stay open.
- Collision shapes are approximate, and a passed physics check means the simulation was stable, not realistic.
- It has been developed and run only on an Apple Silicon Mac.

## Run it

You need Python 3.13, Node.js, FFmpeg and Blender. OpenMVS is optional and adds dense points and photo texture.

```bash
brew install ffmpeg libusb
brew install --cask blender
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt

# One command, from photos to a simulation-ready model
backend/.venv/bin/python -m backend.cli process --input path/to/photos
```

To use the website, start these in two terminals and open the address the second one prints:

```bash
backend/.venv/bin/python -m backend.cli serve
```

```bash
cd frontend && npm ci && npm run dev
```

Run the 80 automated tests:

```bash
backend/.venv/bin/python -m pip install -r backend/requirements-vision.txt 'pytest==9.0.2' 'httpx==0.28.1'
backend/.venv/bin/python -m pytest
```

## More

- [Setup and usage](docs/usage.md): all commands, calibration, OpenMVS, API and output files
- [Implementation audit](docs/implementation-audit.md): versions, measurements and failure analysis
- [Vision experiment](backend/vision_experiment/README.md): training setup and limits
- [Data and image sources](docs/dataset-sources.md): licences and credits
