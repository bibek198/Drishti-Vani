# Drishti-Vani on-device currency classifier (Phase 3)

The spec (`docs/V2-FIXES-AND-WORKFLOW.md` §2.5, "Currency mode") calls for an on-device
classifier that covers every current ₹ note and coin, old and new series, including worn and
folded notes, and that can count a handful ("kul 370 rupaye"). Until this model ships, currency
questions go to the cloud in strict-JSON mode (`/api/inspect` with `mode: "currency"`).

The app already has the hook. `src/engine/reading/currencyClassifier.ts` defines
`CurrencyClassifier`. The QueryEngine calls it before the cloud and speaks its result only when
the reading is confident (`isConfidentCurrency`: confidence is not `low`, the issue is `none`,
and every denomination is a real ₹ note or coin). In every other case it uses the cloud, or
camera guidance when offline. The default is `null`.

## Design: detect, then classify

Counting needs one box per physical note or coin, and naming the denomination needs a
fine-grained classifier. So there are two stages:

1. **Detector (already planned).** The Phase 2 YOLO11n detector in `../` has the classes
   `currency_note` (38) and `coin` (39): one box per note or coin, fanned notes allowed to
   overlap (see `../DATA_COLLECTION.md`). It needs no changes.
2. **Classifier (this folder).** Each box is cropped with 8% padding, deskewed to the long edge,
   resized to 224 × 224 and classified into one of the 45 classes in `classes.yaml`. The app
   merges side and series into a denomination, sums the counts and turns them into a
   `CurrencyReading`, the same shape the cloud returns, so the spoken answer is composed by the
   same deterministic code.

The confidence that goes into `CurrencyReading` is the **minimum** over all crops: `high` when
every crop is at or above `acceptance.deploy_conf` (0.85), `medium` when every crop is at or
above 0.6, otherwise `low`. One unsure note makes the whole reading low, so no amount is spoken.
Any crop classified as `toy_note`, `demonetised_*` or `other_currency` also makes the reading
low, with guidance instead of a total. A crop whose box is cut by the frame edge sets
`issue: "partial"`. A Laplacian-variance blur check below the threshold sets `issue: "blurry"`.

## Classes (`classes.yaml`)

| Group      | Classes                                                                                | Count |
| ---------- | -------------------------------------------------------------------------------------- | ----- |
| `note_new` | ₹10, 20, 50, 100, 200, 500, 2000 (Mahatma Gandhi New Series, 2016 onward) × front/back | 14    |
| `note_old` | ₹10, 20, 50, 100 (Mahatma Gandhi Series, still legal tender) × front/back              | 8     |
| `coin_new` | ₹1, 2, 5, 10, 20 (2019 series) × front (Ashoka Lion) / back (denomination)             | 10    |
| `coin_old` | ₹1, 2, 5, 10 (earlier designs still in circulation) × front/back                       | 8     |
| `reject`   | `demonetised_500_old`, `demonetised_1000`, `toy_note`, `other_currency`, `background`  | 5     |

Front and back are separate classes because the two faces look nothing alike, and one merged
class trains worse. ₹2000 is still classified: it was withdrawn from circulation in 2023 but is
still legal tender, and the app tells the user so. Rare ₹1/₹2/₹5 notes and foreign currency go
to `other_currency`, which the app treats as low confidence.

## Data

Follow the capture and privacy rules in `../DATA_COLLECTION.md`, which cover the same phones,
chest height and lighting. Currency also needs:

- **At least 600 crops per class** (about 27k in all). Use at least 50 distinct physical notes
  per denomination so the model learns the design, not one note's serial number.
- **Conditions:** worn and soiled notes, folded in half and in quarters, crumpled, partly
  covered by fingers, fanned handfuls of 2 to 6 notes, under tube light, sodium street light,
  daylight and the phone torch, on dark and light backgrounds.
- **Hard negatives:** toy "Children Bank of India" notes, demonetised notes, printed photos of
  notes, receipts, visiting cards and coloured paper.
- **Splits by physical note**, not by image, so the test set holds notes the model has never
  seen. Use 70/15/15.
- Store the crops as an ImageNet-style folder tree (`train/<class>/*.jpg`) so ultralytics
  `classify` and torchvision both read it directly. Generate the crops from detector labels
  with the same `common.py` helpers (`read_yolo_labels`, `iter_images`) the detector pipeline
  uses.
- No faces or hands beyond fingertips. Blur any serial-number OCR in published samples.

## Training plan

Primary option: **YOLO11n-cls** (ultralytics), the same toolchain as `../train.py`:

```bash
yolo classify train model=yolo11n-cls.pt data=datasets/currency_v1 imgsz=224 epochs=80 \
     batch=128 patience=15 fliplr=0.0 degrees=180 hsv_v=0.5 erasing=0.3
```

- `degrees=180`: notes are held at any angle. `fliplr=0.0`: a mirrored note is not a real
  note, and mirroring would teach the model to accept one.
- Add the street-camera degradations from `../train.py` (motion blur, low light, ISO noise,
  JPEG artefacts) through Albumentations, plus fold and crease simulation (random perspective
  warp along a line, with shading).

Fallback: **MobileNetV3-Small** (torchvision, ImageNet weights). Fine-tune the head for 10
epochs, then the whole network for 40 epochs at 224 px with label smoothing 0.1. Use this if
YOLO-cls misses the latency target on the reference phone.

Export as for the detector (`../export.py`): int8 LiteRT for Android (calibrate on 300 crops
balanced across classes) and TF.js for the web, writing `classes.json` next to the model. A
TF.js implementation of `CurrencyClassifier` then runs detector crops through the classifier
and returns a `CurrencyReading`.

## Acceptance (`classes.yaml` → `acceptance`)

- Denomination top-1 ≥ 98% on the held-out split, and recall ≥ 95% for **every** denomination,
  including the worn and folded subsets.
- Reject classes (toy, demonetised, foreign) accepted as money in ≤ 0.5% of crops.
- ≤ 40 ms per crop on the reference ₹12k Android phone, so a handful of 5 notes stays under
  the 5 s cloud budget even with detection.
- End-to-end field check: 50 handfuls of 1 to 6 mixed notes and coins. The spoken total is
  either exactly right or replaced by guidance. A wrong total spoken with confidence is a
  release blocker.
