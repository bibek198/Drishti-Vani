# Custom pedestrian-eye-level dataset: collection and labelling guide

IDD is shot from a car bonnet. Drishti-Vani's camera is a phone held at a blind pedestrian's
chest, on footpaths, in markets, at stations and at home. This guide covers how to collect the
**at least 5,000 images** that close that gap and how to label them consistently.

## 1. What to capture

### Camera

- Hold the phone at **chest height (1.1–1.4 m)** and point it forward, tilted 0–15° down, as a
  user would hold it or wear it in a chest mount. Do not shoot at eye height, and do not frame
  shots.
- Use cheap phones: at least half the data should come from ₹10–15k Android phones. Use the main
  camera at default settings, with no night mode and no beauty filters.
- Record **video while walking** at normal pace, then sample 1 frame every 1–2 s. Also take some
  stills while standing. Keep frames from one clip under one `sequence_id`.
- Motion blur, glare, partly hidden objects and objects cut off at the frame edge are **wanted**.
  Drop only frames that are fully black or fully white.

### Coverage targets (minimum per bucket)

| Bucket   | Values (meta.csv `scene` / `lighting` / `weather`)                                                  | Minimum share                |
| -------- | --------------------------------------------------------------------------------------------------- | ---------------------------- |
| scene    | `street`, `market`, `railway_station`, `bus_stand`, `home`, `office`, `hospital`, `temple`, `metro` | ≥ 8% each for the first five |
| lighting | `day`, `dusk`, `night_lit` (street lights), `night_dark`, `indoor`                                  | night ≥ 20% in total         |
| weather  | `dry`, `monsoon_rain`, `wet_after_rain`, `fog_haze`                                                 | monsoon or wet ≥ 15%         |
| region   | at least 4 cities, mixing metro and tier-2 (narrow lanes, unpaved roads)                            | -                            |

### Per-class targets

Aim for at least 300 instances of each class. Ground hazards and head-height hazards come
**only** from this set, so prioritise them:

`pothole`, `open_drain_manhole`, `speed_breaker`, `stairs_up`, `stairs_down`, `kerb_drop`,
`water_logging`, `debris`, `low_branch_wire`, `signboard_low`, `pole`, `bollard`, `handcart`,
`e_rickshaw`, `cycle_rickshaw`, `tractor`, `cow_buffalo`, `door`, `plate`, `keys`, `spectacles`,
`medicine_strip`, `currency_note`, `coin`.

Also include about 5% **hard negatives** with nothing to label: posters showing vehicles, a car
on a TV screen, reflections in shop glass, shadows that look like holes, and painted zebra
crossings. Keep their empty label files.

### meta.csv

Create one row per image. `image` is the path relative to `images/`.

```csv
image,scene,lighting,weather,sequence_id,city,device
walk_0412/f_0007.jpg,market,dusk,wet_after_rain,walk_0412,Pune,redmi_12
```

`merge_datasets.py` uses `sequence_id` to keep each clip on one side of the split. It
stratifies on `lighting`, `weather` and the image's rarest class.

## 2. Tool and export

- Use **CVAT** (self-hosted or app.cvat.ai) or **Label Studio**. Both export "YOLO 1.1" or
  "YOLO" format.
- Create the project labels **in the exact order of `classes.yaml`** (IDs 0–58). Paste the names
  from `classes.json` or `labels.txt`. `merge_datasets.py` rejects any class ID outside that range.
- Use rectangle boxes only, with no attributes. Have a second annotator review 10% of each batch.
- The export layout must be `images/<...>.jpg` and `labels/<...>.txt`, with the same relative
  paths.

## 3. Labelling rules

General rules:

- Box the **visible extent** of the object, tight to its pixels. Do not guess the hidden part.
  Label objects that are partly hidden if at least about 25% is visible or the class is
  unambiguous.
- Label everything of a listed class that is larger than about 10 × 10 px. Do not skip far-away
  vehicles: time-to-collision needs them early.
- People inside vehicles are not labelled. A person **on** a two-wheeler or bicycle gets a
  `person` box, and the vehicle gets its own box.
- If you cannot tell the class, use the **closest class** listed below. Do not leave the object
  unlabelled.

### Vehicles

| Class                | Rule                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto_rickshaw`      | A three-wheeler with a petrol or CNG engine, usually green, yellow or black, including goods autos (Ape). Box the whole body, including any passengers' legs that stick out. |
| `e_rickshaw`         | A battery three-wheeler (toto): open sides, boxy canopy, often blue or white, and a much quieter engine. When unsure between auto and e-rickshaw, choose `auto_rickshaw`.    |
| `cycle_rickshaw`     | A pedal-powered three-wheeler for passengers or goods.                                                                                                                       |
| `motorcycle_scooter` | All motorised two-wheelers, parked or moving.                                                                                                                                |
| `handcart`           | A push cart, a hawker's thela or a vegetable cart, with or without a person pushing it.                                                                                      |
| `tractor`            | A tractor. A trailer it tows is part of the same box only if the two are visually joined; otherwise label the trailer `truck`.                                               |
| `truck`              | Goods vehicles, tempos (Tata Ace and the like), tankers and JCBs.                                                                                                            |
| `bus`                | Public buses, private buses and school buses, including minibuses with more than 12 seats.                                                                                   |
| `car`                | Cars, SUVs, vans and jeeps.                                                                                                                                                  |

### Ground hazards (label where they meet the walking surface)

| Class                | Rule                                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pothole`            | A depression in the road or footpath that you can see as a hole, at least about 15 cm across. Box the rim.                                                                        |
| `open_drain_manhole` | An open nala or drain channel, an uncovered or broken manhole, or a missing slab over a drain. A **closed, intact** manhole cover is not labelled.                                |
| `speed_breaker`      | A raised hump or rumble strip across a road.                                                                                                                                      |
| `stairs_up`          | A flight of at least 2 steps going **up** from the viewer. Box the whole visible flight.                                                                                          |
| `stairs_down`        | A flight of at least 2 steps going **down** from the viewer. Often only the top edge and the first riser are visible: box from that edge to the furthest visible step.            |
| `kerb_drop`          | A **single** level change of 10 cm or more: a footpath edge down to the road, a platform edge, or a single step. Rule: one step is `kerb_drop`, two or more steps are `stairs_*`. |
| `water_logging`      | Standing water on the walking path whose depth you cannot judge. Thin wet sheen is not labelled.                                                                                  |
| `debris`             | Construction rubble, sand or brick piles, fallen branches on the ground, or dumped waste you would trip over.                                                                     |

### Head-height and vertical obstacles

| Class             | Rule                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `low_branch_wire` | A branch, hanging wire, cable or rope crossing the walking path between about 1.0 and 2.1 m above the ground. Box only the part over the path. Overhead power lines high above are not labelled. |
| `signboard_low`   | A shop board, banner or awning edge that sticks out into the path between about 1.0 and 2.1 m. Truck tailboards and protruding loads at that height also count.                                  |
| `pole`            | Electric, telephone and street-light poles, plus tree trunks standing on the footpath. Box from the ground up to the top edge of the frame.                                                      |
| `bollard`         | Short posts (under 1.2 m) and barricade stands.                                                                                                                                                  |

### Animals, indoor objects and personal items

- `cow_buffalo`: cows, buffaloes, oxen and bulls. `dog`: any dog. Do not label goats, pigs or
  cats.
- `door`: the door leaf or an open doorway, including a lift door. `glass_cup`: tumblers, steel
  glasses, cups and kulhads.
- `medicine_strip`: blister strips and tablet foils. `currency_note`: each **note** gets its own
  box. Fanned notes may overlap. `coin`: each coin.
- `spectacles`, `keys` and `phone`: label them whenever they are visible, even when small. These
  are "where did I put it" targets.

## 4. Privacy (mandatory before data leaves the capture device or team drive)

- **Blur every face and every vehicle number plate** before sharing, uploading to a cloud
  labelling tool, or publishing. Use an automated pass, then a manual check: for example a face
  detector (RetinaFace or YuNet) plus a plate detector, followed by Gaussian blur or pixelation.
  Boxes stay valid because blurring does not move anything.
- Get verbal consent where people are the main subject. Do not film inside homes without the
  owner's consent, and do not film children close up. Do not capture screens that show personal
  data.
- Strip EXIF GPS (`exiftool -gps:all= -overwrite_original`). Keep the city name only in
  `meta.csv`.
- Keep the raw, unblurred footage in encrypted storage with access limited to the capture team,
  and delete it once the blurred copy has been checked.
- The held-out validation images follow the same rules.
