# Drishti-Vani India detector (Phase 2)

This pipeline replaces COCO-SSD lite with a YOLO11n detector (YOLOv8n as fallback) fine-tuned on
Indian classes: auto-rickshaws, e-rickshaws, potholes, open drains, stairs, kerb drops, low
branches and wires, and more. See `docs/V2-FIXES-AND-WORKFLOW.md` §1.1, §2.2 (point 7) and
"PHASE 2".

`classes.yaml` is the single source of truth for class names and IDs (59 classes). The IDs are
stable: never renumber them.

## Pipeline

```text
IDD Detection (VOC XML) ──convert_idd.py──┐
custom eye-level set (CVAT/Label Studio) ─┼─merge_datasets.py──► data.yaml ──train.py──► best.pt
COCO indoor subset (optional) ────────────┘                                            │
                                     eval.py ◄── (mAP50, recall, latency gate) ◄──────┤
                                                                                       ▼
                                   export.py ──► drishti_yolo_int8.tflite (Android)
                                             └─► web_model/model.json + classes.json (web)
```

```bash
cd training
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install torch --index-url https://download.pytorch.org/whl/cu121   # match your CUDA
pip install -r requirements.txt

# 1. IDD → YOLO. First run: inspect relabel_queue.csv (ambiguous "vehicle fallback" / "animal")
python convert_idd.py --idd-root /data/IDD_Detection --out datasets/idd_yolo
#    optionally fill resolved_class in relabel_queue.csv (copy it first), then re-run:
python convert_idd.py --idd-root /data/IDD_Detection --out datasets/idd_yolo \
                      --relabel datasets/idd_relabel_filled.csv

# 2. Merge with the custom chest-height set (+ optional COCO indoor images)
python merge_datasets.py --idd datasets/idd_yolo \
    --custom /data/drishti_custom --custom-meta /data/drishti_custom/meta.csv \
    --coco-json /data/coco/annotations/instances_train2017.json \
    --coco-images /data/coco/train2017 --out datasets/drishti_v1

# 3. Train (about 150 epochs; around 10 h on one RTX 3090 for roughly 45k images)
python train.py --data datasets/drishti_v1/data.yaml               # YOLO11n
python train.py --data datasets/drishti_v1/data.yaml --arch auto   # falls back to YOLOv8n

# 4. Evaluate against the acceptance criteria (exit code 1 on FAIL)
python eval.py --weights runs/drishti/india_yolo11n/weights/best.pt \
               --data datasets/drishti_v1/data.yaml \
               --device-log phone_benchmark.txt        # see "Latency" below

# 5. Export for Android (int8 LiteRT) and web (TF.js)
python export.py --weights runs/drishti/india_yolo11n/weights/best.pt \
                 --data datasets/drishti_v1/data.yaml --out exports/v1 \
                 --web-out ../public/models/drishti-yolo
```

Smoke test without the full dataset: `convert_idd.py --limit 200` converts only the first 200
frames of each split, and `train.py --set epochs=1 fraction=0.05` trains on a small slice.

## IDD label mapping

IDD Detection has 15 labels. `convert_idd.py` (`IDD_LABEL_MAP`) maps them as follows:

| IDD label          | Drishti class        | Why                                                                                                                                                       |
| ------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `person`           | `person`             |                                                                                                                                                           |
| `rider`            | `person`             | This follows the COCO convention: the rider gets a person box, and the two-wheeler under them gets its own box.                                           |
| `car`              | `car`                |                                                                                                                                                           |
| `bus`              | `bus`                |                                                                                                                                                           |
| `truck`            | `truck`              |                                                                                                                                                           |
| `autorickshaw`     | `auto_rickshaw`      | This is the class the acceptance gate measures (recall of at least 90%).                                                                                  |
| `motorcycle`       | `motorcycle_scooter` | IDD makes no distinction between scooters and motorcycles, and neither do we.                                                                             |
| `bicycle`          | `bicycle`            |                                                                                                                                                           |
| `traffic light`    | `traffic_light`      |                                                                                                                                                           |
| `caravan`          | `truck`              | In IDD these are tempos, tempo-travellers and goods vans.                                                                                                 |
| `trailer`          | `truck`              | A towed goods body.                                                                                                                                       |
| `vehicle fallback` | ambiguous            | This label mixes e-rickshaws, tractors, handcarts, cycle-rickshaws, tempos and JCBs. Each box goes to `relabel_queue.csv`.                                |
| `animal`           | ambiguous            | This label mixes cows, buffaloes, dogs, goats and pigs. Each box goes to `relabel_queue.csv`.                                                             |
| `traffic sign`     | dropped              | These are mounted high on poles, so they are not the `signboard_low` head-height hazard. Dropping a sign box does not teach a hazard class as background. |
| `train`            | dropped              | A train is never on the walking path.                                                                                                                     |
| any other label    | dropped              | These are counted in `idd_stats.json` so that new labels are noticed.                                                                                     |

You can resolve ambiguous boxes in `relabel_queue.csv` by setting `resolved_class` to an allowed
target or to `drop`. For `vehicle fallback` the allowed targets are `e_rickshaw`, `tractor`,
`handcart`, `cycle_rickshaw` and the other vehicle classes. For `animal` they are `cow_buffalo`
and `dog`. Unresolved boxes follow `--ambiguous`:

- `drop_image` (the default) skips the whole frame, so a real cow is never learnt as background.
- `drop_box` keeps the frame but loses the box. You get more data, but noisier negatives.

Boxes smaller than 2 px after clipping are dropped as degenerate.

## COCO mapping (optional, train only)

`merge_datasets.py` (`COCO_LABEL_MAP`) takes only COCO images that contain an indoor or
personal-item class, capped by `--coco-max-per-class` and filling the rarest classes first. Every
mapped box in a chosen image is kept: if the image also shows a person or a car, those boxes stay,
so people are not learnt as background. Images with `iscrowd` regions are skipped.

| COCO                                | Drishti                |
| ----------------------------------- | ---------------------- |
| backpack, handbag, suitcase         | `bag`                  |
| cup, wine glass                     | `glass_cup`            |
| couch                               | `sofa`                 |
| dining table                        | `table`                |
| cell phone                          | `phone`                |
| cow                                 | `cow_buffalo`          |
| motorcycle                          | `motorcycle_scooter`   |
| person, bicycle, car, bus, truck, … | same name (snake_case) |

COCO has no `door`, `plate`, `keys`, `spectacles`, `medicine_strip`, `currency_note` or `coin`.
These classes come only from the custom set (see `DATA_COLLECTION.md`).

## Splits

- IDD keeps its official train/val split, which is already sequence-disjoint.
- The custom set is split by `sequence_id` (one walk or one clip), so near-duplicate frames
  never leak from train into val. It is stratified on `rarest_class,lighting,weather` by default.
  Every stratum with at least 2 clips puts at least 1 clip in val.
- COCO goes to **train only**.
- `data.yaml` has three splits. `val` is the held-out Indian set (IDD val plus custom val) and is
  the acceptance gate. `test` is custom val alone (eye-level), the strictest view.
- `split_report.json` lists per-class counts and any class missing from val.

## Augmentation (train.py)

On top of ultralytics' mosaic, mixup, HSV, flip and scale augmentation, `train.py` replaces the
default Albumentations step with street degradations: motion blur, gamma and brightness darkening
(night), ISO and Gaussian noise, rain streaks, light fog and JPEG compression. If a future
ultralytics release moves its internals, the patch logs a message and training continues with the
defaults; `--no-custom-aug` forces that. Override any ultralytics argument with
`--set key=value`.

## Acceptance (eval.py)

The thresholds come from `classes.yaml` → `acceptance`:

| Check                          | Threshold | How it is measured                                                                              |
| ------------------------------ | --------- | ----------------------------------------------------------------------------------------------- |
| mAP50                          | ≥ 0.70    | ultralytics validator on the `val` split (held-out Indian set)                                  |
| auto_rickshaw recall           | ≥ 0.90    | greedy IoU ≥ 0.5 matching at the deployment confidence (0.35), not at ultralytics' max-F1 point |
| latency on the reference phone | < 120 ms  | parsed from LiteRT `benchmark_model` output (`--device-log` or `--latency-cmd`)                 |
| FPS                            | ≥ 10      | 1000 / mean latency                                                                             |

A gated class with no ground truth counts as a **FAIL**. If latency is not measured, it is
reported as "not measured" and does not gate. `--tflite` host timings are informational only.

### Latency on the reference phone (₹12k, 4 GB RAM)

```bash
adb push exports/v1/drishti_yolo_int8.tflite /data/local/tmp/
adb push benchmark_model /data/local/tmp/   # LiteRT prebuilt android_aarch64 benchmark binary
adb shell /data/local/tmp/benchmark_model --graph=/data/local/tmp/drishti_yolo_int8.tflite \
          --num_threads=4 --use_xnnpack=true > phone_benchmark.txt
python eval.py ... --device-log phone_benchmark.txt
# or let eval.py run it:  --latency-cmd "adb shell /data/local/tmp/benchmark_model --graph=..."
```

## Outputs and runtime contracts

The exported models keep the raw YOLO head (`nms=False`). The output has shape `[1, 4 + nc, N]`
(N = 8400 at 640 px). Rows 0–3 are box centre x, centre y, width and height. Rows 4 and up are
per-class scores, already passed through a sigmoid.

- **TF.js** (`web_model/`): the input is NHWC float32 `[1, 640, 640, 3]` in [0, 1], letterboxed
  with grey 114 padding. Boxes are in input pixels. `classes.json` is the class-name list in ID
  order. The web loader is `src/engine/vision/yoloDetector.ts`.
- **LiteRT int8** (`drishti_yolo_int8.tflite`): int8 weights and activations with float32 I/O.
  The input is the same as for TF.js. Ultralytics normalises the boxes to [0, 1].
  `labels.txt` has one name per line, in ID order.

## Using the model in the app

The web app picks its detector at start-up (`src/engine/vision/detectorSelection.ts`):

1. If `public/models/drishti-yolo/model.json` is reachable and the preference allows it, the app
   loads the India YOLO model, warms it up and uses it.
2. If the files are missing, or if the model fails to load or warm up (for example when
   `classes.json` does not match the output head), the app uses COCO-SSD.

The active detector is reported in the runtime's `ready` status (`detector: 'yolo' | 'coco-ssd'`),
in `#app-root[data-vision-detector]`, in `#hud-canvas[data-detector]` and as a `MODEL · …` chip on
the evaluator HUD.

### Dropping in a real export

```bash
python export.py --weights runs/drishti/india_yolo11n/weights/best.pt                  --data datasets/drishti_v1/data.yaml --out exports/v1                  --web-out ../public/models/drishti-yolo
```

If you exported elsewhere, copy the TF.js folder by hand. The folder must contain:

```text
public/models/drishti-yolo/
├── model.json              # TF.js graph model (format: graph-model, nms=False)
├── group1-shard*.bin       # weight shards listed in model.json
└── classes.json            # class names in ID order, as in classes.yaml
```

Then reload the app; no code change is needed. The model files are build output: do not commit
them. Serve them from the deployment, or from a CDN by changing `defaultYoloModelUrls`.

### Detector override

| How                                       | Effect                                                        |
| ----------------------------------------- | ------------------------------------------------------------- |
| nothing (default `auto`)                  | YOLO if `model.json` is reachable, COCO-SSD otherwise         |
| `?detector=coco-ssd` in the URL           | always COCO-SSD (useful for A/B comparisons)                  |
| `?detector=yolo`                          | try YOLO without the reachability probe, fall back on failure |
| `localStorage['dv.detector'] = '<value>'` | the same values, persisted; the URL wins                      |

### Thresholds and labels

Each detector has its own thresholds in `VISION.DETECTOR_THRESHOLDS`
(`src/config/constants.ts`): YOLO uses confidence 0.3 and up to 30 boxes; COCO-SSD uses 0.35 and
up to 20 boxes. The same floor is used by the spatial buffer at ingest.

Whichever detector runs, labels are normalized at ingest to the `classes.yaml` names
(`src/engine/vision/labels.ts`). For example, COCO `motorcycle` becomes `motorcycle_scooter`,
`cell phone` becomes `phone` and `cow` becomes `cow_buffalo`. COCO-only classes keep their name
in snake_case (`fire_hydrant`). Spoken names in Hindi, Gujarati and English come from the same
file (`spokenLabel`). When you add a class to `classes.yaml`, add it to `CANONICAL_CLASSES`,
`CLASS_GROUPS` and `SPOKEN_NAMES` too; `labels.test.ts` fails until you do.

### Smoke test without a trained model

`scripts/make-fake-yolo.mjs` writes a random-weight graph model with the real contract (input
`[1, 640, 640, 3]`, output `[1, 63, 8400]`, 59 classes from `classes.yaml`). The weights are
about 1 KB:

```bash
node scripts/make-fake-yolo.mjs              # writes public/models/drishti-yolo/
npm run dev                                  # the HUD shows "MODEL · YOLO-IN" and noise boxes
rm -r public/models/drishti-yolo             # back to COCO-SSD
```

The fake model's boxes are noise; it only proves that the probe, the loader, decoding, NMS, label
normalization and the HUD work in a real browser. `src/engine/vision/fakeYolo.smoke.test.ts`
runs the same model through TF.js in the unit tests.

## Tests

```bash
cd training && python -m pytest -q
```

The tests cover the class list, the IDD and COCO mappings, VOC parsing, box conversion, relabel
validation, the stratified group split, calibration sampling, recall matching, the acceptance
logic and benchmark parsing. They do not need torch, ultralytics or a GPU. The albumentations test
is skipped if albumentations is not installed.
