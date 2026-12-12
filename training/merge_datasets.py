#!/usr/bin/env python3
"""Merge IDD (converted), the custom pedestrian-eye-level set and optional COCO indoor subsets
into one ultralytics dataset with a stratified, leakage-free split.

Sources
  --idd     output of convert_idd.py. Its official train/val split is kept: IDD val is part of
            the held-out Indian validation set.
  --custom  the chest-height Drishti set (see DATA_COLLECTION.md), exported from CVAT /
            Label Studio in YOLO format with class IDs from classes.yaml:
              <custom>/images/**.jpg   <custom>/labels/**.txt   (same relative paths)
            Optional --custom-meta CSV with columns: image,scene,lighting,weather,sequence_id
            (``image`` relative to <custom>/images). Frames that share a sequence_id (one video
            clip / one walk) always land on the same side of the split, so near-duplicate
            frames cannot leak from train into val.
  --coco-json / --coco-images
            optional COCO instances JSON + image dir. Only images containing an indoor or
            personal-item class are taken (capped per class), and they go to TRAIN ONLY: the
            validation set stays 100% Indian.

Output
  <out>/images/{train,val}/{idd,custom,coco}/...   <out>/labels/... (mirrors images)
  <out>/data.yaml     train = everything for training
                      val   = held-out Indian set (IDD val + custom val)  <- acceptance gate
                      test  = custom val only (eye-level Indian; the strictest view)
  <out>/manifest.csv  <out>/split_report.json
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (  # noqa: E402
    ClassSpec,
    YoloBox,
    coco_to_yolo,
    iter_images,
    label_path_for,
    load_classes,
    place_file,
    read_yolo_labels,
    write_data_yaml,
    write_yolo_labels,
)

# COCO category name -> Drishti class. Unlisted COCO categories are dropped.
COCO_LABEL_MAP: dict[str, str] = {
    "person": "person",
    "bicycle": "bicycle",
    "car": "car",
    "motorcycle": "motorcycle_scooter",
    "bus": "bus",
    "truck": "truck",
    "traffic light": "traffic_light",
    "bench": "bench",
    "dog": "dog",
    "cow": "cow_buffalo",
    "backpack": "bag",
    "handbag": "bag",
    "suitcase": "bag",
    "umbrella": "umbrella",
    "bottle": "bottle",
    "wine glass": "glass_cup",
    "cup": "glass_cup",
    "bowl": "bowl",
    "chair": "chair",
    "couch": "sofa",
    "potted plant": "potted_plant",
    "bed": "bed",
    "dining table": "table",
    "toilet": "toilet",
    "tv": "tv",
    "laptop": "laptop",
    "mouse": "mouse",
    "remote": "remote",
    "keyboard": "keyboard",
    "cell phone": "phone",
    "microwave": "microwave",
    "oven": "oven",
    "sink": "sink",
    "refrigerator": "refrigerator",
    "book": "book",
    "clock": "clock",
    "scissors": "scissors",
    "toothbrush": "toothbrush",
}

# Groups whose classes make a COCO image worth taking.
COCO_SEED_GROUPS = ("indoor_furniture", "personal_item")


@dataclass(frozen=True)
class Item:
    """One image to place. ``key`` is unique; ``group`` ties frames from one clip together."""

    key: str
    source: str
    image: Path
    boxes: tuple[YoloBox, ...]
    group: str
    stratum: str = ""


# ─────────────────────────────── splitting ───────────────────────────────


def class_frequencies(items: Iterable[Item]) -> Counter:
    freq: Counter = Counter()
    for it in items:
        freq.update(b[0] for b in it.boxes)
    return freq


def rarest_class(boxes: Sequence[YoloBox], freq: Counter, names: Sequence[str]) -> str:
    """Name of the globally rarest class present in the image ('background' if none).
    Stratifying on it guarantees rare classes (pothole, stairs_down …) appear in val."""
    if not boxes:
        return "background"
    cls = min({b[0] for b in boxes}, key=lambda c: (freq.get(c, 0), c))
    return names[cls]


def stratified_group_split(
    items: Sequence[Item], val_frac: float, seed: int = 0
) -> tuple[list[Item], list[Item]]:
    """Split by group (clip), stratified by each group's majority stratum.

    Deterministic for a given seed. Every stratum with ≥ 2 groups contributes ≥ 1 group to
    val and keeps ≥ 1 in train; single-group strata stay in train.
    """
    if not 0.0 <= val_frac < 1.0:
        raise ValueError("val_frac must be in [0, 1)")
    groups: dict[str, list[Item]] = defaultdict(list)
    for it in items:
        groups[it.group].append(it)
    by_stratum: dict[str, list[str]] = defaultdict(list)
    for gid in sorted(groups):
        stratum = Counter(i.stratum for i in groups[gid]).most_common(1)[0][0]
        by_stratum[stratum].append(gid)

    rng = random.Random(seed)
    val_groups: set[str] = set()
    for stratum in sorted(by_stratum):
        gids = by_stratum[stratum]
        rng.shuffle(gids)
        n = len(gids)
        n_val = round(n * val_frac)
        if val_frac > 0 and n >= 2:
            n_val = min(max(n_val, 1), n - 1)
        val_groups.update(gids[:n_val])
    train = [i for i in items if i.group not in val_groups]
    val = [i for i in items if i.group in val_groups]
    return train, val


def make_stratum_fn(
    fields: Sequence[str], meta: dict[str, dict[str, str]], freq: Counter, names: Sequence[str]
) -> Callable[[str, Sequence[YoloBox]], str]:
    def fn(key: str, boxes: Sequence[YoloBox]) -> str:
        row = meta.get(key, {})
        parts = []
        for f in fields:
            if f == "rarest_class":
                parts.append(rarest_class(boxes, freq, names))
            else:
                parts.append((row.get(f) or "unknown").strip().lower())
        return "|".join(parts)

    return fn


# ─────────────────────────────── sources ───────────────────────────────


def load_yolo_tree(root: Path, source: str, nc: int) -> list[Item]:
    """Read images/** + labels/** (same relative paths). Rejects out-of-range class IDs."""
    images_root, labels_root = root / "images", root / "labels"
    items = []
    for img in iter_images(images_root):
        rel = img.relative_to(images_root).with_suffix("").as_posix()
        boxes = tuple(read_yolo_labels(label_path_for(img, images_root, labels_root)))
        bad = [b for b in boxes if not 0 <= b[0] < nc]
        if bad:
            raise ValueError(f"{img}: class id {bad[0][0]} outside 0..{nc - 1}; was it exported "
                             "with the classes.yaml order?")
        items.append(Item(key=rel, source=source, image=img, boxes=boxes, group=rel))
    return items


def idd_split_items(idd_items: Iterable[Item], split: str) -> list[Item]:
    """convert_idd.py keys look like '<split>/idd/<id>'. Keep one split, key = '<id>'.
    The group is the IDD sequence directory, so frames of one drive stay together."""
    prefix = f"{split}/idd/"
    out = []
    for i in idd_items:
        if i.key.startswith(prefix):
            key = i.key[len(prefix):]
            out.append(Item(key=key, source="idd", image=i.image, boxes=i.boxes,
                            group="idd:" + key.rsplit("/", 1)[0]))
    return out


def load_meta(csv_path: Path | None) -> dict[str, dict[str, str]]:
    if not csv_path:
        return {}
    with open(csv_path, newline="", encoding="utf-8") as f:
        return {Path(r["image"]).with_suffix("").as_posix(): r for r in csv.DictReader(f)}


def coco_items(
    coco: dict, images_dir: Path, spec: ClassSpec, max_per_class: int, seed: int = 0
) -> list[Item]:
    """Select COCO images with indoor/personal-item classes and convert their mapped boxes."""
    cat_to_cls: dict[int, int] = {}
    for cat in coco["categories"]:
        target = COCO_LABEL_MAP.get(cat["name"])
        if target is not None:
            cat_to_cls[cat["id"]] = spec.id_of(target)
    seed_cls = {spec.id_of(n) for g in COCO_SEED_GROUPS for n in spec.groups.get(g, [])}

    images = {im["id"]: im for im in coco["images"]}
    anns: dict[int, list[dict]] = defaultdict(list)
    for a in coco["annotations"]:
        if a["category_id"] in cat_to_cls:
            anns[a["image_id"]].append(a)

    per_image: dict[int, tuple[YoloBox, ...]] = {}
    for img_id, alist in anns.items():
        if any(a.get("iscrowd", 0) for a in alist):
            continue  # crowd regions have no instance boxes: they would teach background
        im = images[img_id]
        boxes = []
        for a in alist:
            yolo = coco_to_yolo(a["bbox"], im["width"], im["height"])
            if yolo is not None:
                boxes.append((cat_to_cls[a["category_id"]], *yolo))
        if any(b[0] in seed_cls for b in boxes):
            per_image[img_id] = tuple(boxes)

    # Fill rarest seed classes first so the cap does not starve them.
    by_cls: dict[int, list[int]] = defaultdict(list)
    for img_id, boxes in sorted(per_image.items()):
        for c in {b[0] for b in boxes} & seed_cls:
            by_cls[c].append(img_id)
    rng = random.Random(seed)
    chosen: set[int] = set()
    taken: Counter = Counter()
    for c in sorted(by_cls, key=lambda c: (len(by_cls[c]), c)):
        candidates = by_cls[c][:]
        rng.shuffle(candidates)
        for img_id in candidates:
            if taken[c] >= max_per_class:
                break
            if img_id in chosen:
                continue  # already counted for c when it was chosen for another class
            chosen.add(img_id)
            for cc in {b[0] for b in per_image[img_id]} & seed_cls:
                taken[cc] += 1
    out = []
    for img_id in sorted(chosen):
        name = images[img_id]["file_name"]
        key = Path(name).with_suffix("").as_posix()
        out.append(Item(key=key, source="coco", image=images_dir / name,
                        boxes=per_image[img_id], group=f"coco:{key}"))
    return out


# ─────────────────────────────── writing ───────────────────────────────


def place_items(items: Iterable[Item], out: Path, split: str, file_mode: str) -> list[dict]:
    rows = []
    for it in items:
        rel = Path(it.source) / f"{it.key}{it.image.suffix.lower()}"
        place_file(it.image, out / "images" / split / rel, file_mode)
        write_yolo_labels((out / "labels" / split / rel).with_suffix(".txt"), it.boxes)
        rows.append({"split": split, "source": it.source, "path": f"images/{split}/{rel.as_posix()}",
                     "group": it.group, "stratum": it.stratum, "boxes": len(it.boxes)})
    return rows


def split_report(splits: dict[str, list[Item]], names: Sequence[str]) -> dict:
    rep: dict = {}
    for split, items in splits.items():
        freq = class_frequencies(items)
        rep[split] = {
            "images": len(items),
            "by_source": dict(Counter(i.source for i in items)),
            "class_counts": {names[c]: n for c, n in sorted(freq.items())},
            "missing_classes": [n for i, n in enumerate(names) if freq.get(i, 0) == 0],
        }
    return rep


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--idd", type=Path, help="convert_idd.py output directory")
    ap.add_argument("--custom", type=Path, help="custom eye-level YOLO export")
    ap.add_argument("--custom-meta", type=Path, help="CSV: image,scene,lighting,weather,sequence_id")
    ap.add_argument("--coco-json", type=Path, help="COCO instances_*.json")
    ap.add_argument("--coco-images", type=Path, help="COCO image directory")
    ap.add_argument("--coco-max-per-class", type=int, default=1500)
    ap.add_argument("--val-frac", type=float, default=0.15, help="custom-set val fraction")
    ap.add_argument("--stratify-by", default="rarest_class,lighting,weather",
                    help="comma list of rarest_class and/or custom-meta columns")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", type=Path, default=Path("datasets/drishti_v1"))
    ap.add_argument("--file-mode", choices=["copy", "hardlink", "symlink"], default="hardlink")
    args = ap.parse_args(argv)
    if not (args.idd or args.custom):
        ap.error("need at least one of --idd / --custom")

    spec = load_classes()
    train: list[Item] = []
    val: list[Item] = []
    custom_val: list[Item] = []

    if args.idd:
        idd_all = load_yolo_tree(args.idd, "idd", spec.nc)
        for split, bucket in (("train", train), ("val", val)):
            sub = idd_split_items(idd_all, split)
            bucket.extend(sub)
            print(f"[merge] idd {split}: {len(sub)} images")

    if args.custom:
        meta = load_meta(args.custom_meta)
        raw = load_yolo_tree(args.custom, "custom", spec.nc)
        freq = class_frequencies(raw)
        stratum = make_stratum_fn([f.strip() for f in args.stratify_by.split(",") if f.strip()],
                                  meta, freq, spec.names)
        items = [Item(key=i.key, source="custom", image=i.image, boxes=i.boxes,
                      group=(meta.get(i.key, {}).get("sequence_id") or i.key),
                      stratum=stratum(i.key, i.boxes)) for i in raw]
        c_train, custom_val = stratified_group_split(items, args.val_frac, args.seed)
        train += c_train
        val += custom_val
        print(f"[merge] custom: {len(c_train)} train / {len(custom_val)} val")

    if args.coco_json:
        if not args.coco_images:
            ap.error("--coco-images is required with --coco-json")
        coco = json.loads(args.coco_json.read_text(encoding="utf-8"))
        extra = coco_items(coco, args.coco_images, spec, args.coco_max_per_class, args.seed)
        train += extra
        print(f"[merge] coco: {len(extra)} train images")

    rows = place_items(train, args.out, "train", args.file_mode)
    rows += place_items(val, args.out, "val", args.file_mode)
    with open(args.out / "manifest.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["split", "source", "path", "group", "stratum", "boxes"])
        w.writeheader()
        w.writerows(rows)
    report = split_report({"train": train, "val": val, "test": custom_val}, spec.names)
    (args.out / "split_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    splits = {"train": "images/train", "val": "images/val"}
    if custom_val:
        splits["test"] = "images/val/custom"
    write_data_yaml(args.out / "data.yaml", args.out, spec.names, **splits)
    if report["val"]["missing_classes"]:
        print(f"[merge] WARNING: no val boxes for {report['val']['missing_classes']}")
    print(f"[merge] wrote {args.out / 'data.yaml'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
