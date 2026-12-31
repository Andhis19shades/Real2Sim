# Drone mapping example

40 public drone photos of a neighbourhood went through the normal Real2Sim pipeline and became a 3D model. A pre-trained YOLO model then marked cars in the same 40 photos.

![The 3D model seen from above at an angle, with a road, houses, tennis courts, a car park and trees](images/drone-model.jpg)

## Result

| | |
|---|---|
| Photos placed | 40 of 40 |
| Total time | 10 min 36 s on a 16 GB Mac |
| Peak memory | about 5.0 GB |
| Model size | 176,160 vertices, 349,868 faces |
| Average position error in the photos | 0.90 pixels |
| Car marking (separate step) | 246 boxes in 33 of 40 photos, 37 s, about 270 MB |

All measured values are in [`results/sheffield-cross.json`](results/sheffield-cross.json).

COLMAP worked out where each photo was taken, OpenMVS made the dense points, and Open3D made the surface.

## Why photos failed in the earlier aerial test

In an earlier test on different photos, 14 of 40 could not be placed. There were two causes.

1. **A software problem, now fixed.** Preparing the photos removed the camera details stored in each file. COLMAP then treated the 40 photos as 40 different cameras and started from a wrong zoom value. The pipeline now reads those details first and uses one shared lens for photos from the same camera.
2. **Not enough overlap.** Most of the other failed photos are at the edges of the flight and share little ground with their neighbours. Software cannot fix that. Looser matching limits placed 33 to 35 photos, but were not used because they could put photos in the wrong place.

| | Before | After |
|---|---|---|
| Earlier aerial photos placed | 26 of 40 | 30 of 40 |
| Sheffield Cross photos placed | 40 of 40 | 40 of 40 |
| Sheffield Cross, time to place the photos | 232 s | 30 s |
| Sheffield Cross, total time | 780 s | 636 s |

Sheffield Cross already placed every photo before the fix, so there the gain was speed. Its "after" run also used more detailed surface settings.

## What worked

- The houses, road, car park and tennis courts are recognisable in the model.
- As a shape check, the model was fitted to 5 surveyed ground points. The typical horizontal difference was 0.47 m. Heights could not be checked, because the file has only placeholder heights.
- In one car park photo checked by hand (DJI_0211), 18 of 20 cars were marked and no box was wrong.

![The car park in photo DJI_0211, with boxes around 18 cars](images/drone-cars.jpg)

## What did not work

- The YOLO model is **pre-trained**. It was not trained in this project.
- Every box was looked at once by eye. 10 of the 246 are not vehicles (trampolines, sun umbrellas, a flag and part of a building), and one is a motorbike marked as a car.
- The model's van, truck and bus labels were not usable here. All 25 of those boxes were wrong, mostly a white slab on the grass, so only its car label is shown. Pickups are marked as cars.
- Some cars are missed, mainly under trees or at photo edges. The same car is counted again in each photo, so 246 is not the number of cars.
- Trees and the outer edges of the model are rough, with some holes and dark patches.
- The model has no real-world size set, so distances cannot be read from it yet.

## Photos and licence

[Sheffield Cross](https://github.com/pierotofy/drone_dataset_sheffield_cross) by Piero Toffanin, released into the public domain (Unlicense). 40 of its 172 photos were used. The YOLO model file is [YOLOv9-t VisDrone preview](https://huggingface.co/ander-alvarez/visdrone-yolo9-preview), listed as MIT.

## Run it again

Upload the 40 photos on the website, or use the command line. Then mark the cars, replacing `RUN_ID` and `MODEL.onnx`:

```bash
python -m backend.vision_experiment.vehicle_photos --run-dir data/outputs/RUN_ID --model MODEL.onnx --min-pixels 90 --classes car
```

This run used the default settings except `mesh_max_points` 150000 and `poisson_depth` 10.
