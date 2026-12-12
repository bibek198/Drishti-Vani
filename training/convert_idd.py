#!/usr/bin/env python3
"""Convert IDD Detection (India Driving Dataset, IIIT-H; Pascal-VOC XML) to YOLO format.

Input layout (as distributed by https://idd.insaan.iiit.ac.in/):

    IDD_Detection/
      Annotations/<subset>/<sequence>/<frame>.xml
      JPEGImages/<subset>/<sequence>/<frame>.jpg
      train.txt  val.txt  test.txt      # ids like  highquality_16k/frontFar/BLR-.../000123

Output (ultralytics layout; IDD's official split is sequence-disjoint, so it is kept as is):

    <out>/images/{train,val}/idd/<id>.jpg
    <out>/labels/{train,val}/idd/<id>.txt
    <out>/data.yaml  <out>/idd_stats.json  <out>/relabel_queue.csv

Label mapping (see README "IDD label mapping" for the rationale):

    IDD label          -> Drishti class
    person             -> person
    rider              -> person          (COCO convention: the rider is a person box; the
                                           motorcycle/bicycle under them is its own box)
    car                -> car
    bus                -> bus
    truck              -> truck
    autorickshaw       -> auto_rickshaw
    motorcycle         -> motorcycle_scooter
    bicycle            -> bicycle
    traffic light      -> traffic_light
    caravan            -> truck           (in IDD these are tempos / tempo-travellers / vans)
    trailer            -> truck           (towed goods body; tractor trailers are rare)
    vehicle fallback   -> AMBIGUOUS       (e-rickshaws, tractors, handcarts, cycle-rickshaws,
                                           tempos, JCBs ... → relabel queue)
    animal             -> AMBIGUOUS       (cows, buffaloes, dogs, goats, pigs ... → relabel)
    traffic sign       -> dropped         (mounted high on poles; not a head-height hazard)
    train              -> dropped         (never on the walking path)
    anything else      -> dropped, counted in idd_stats.json

AMBIGUOUS boxes are written to relabel_queue.csv. Fill its ``resolved_class`` column with a
Drishti class name (or ``drop``) and pass it back with ``--relabel``. Unresolved ambiguous
boxes follow ``--ambiguous``:
    drop_image (default): skip the whole image, so a real cow is never taught as background;
    drop_box:             keep the image and silently drop the box (more data, noisier).
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (  # noqa: E402
    ClassSpec,
    YoloBox,
    load_classes,
    place_file,
    voc_to_yolo,
    write_data_yaml,
    write_yolo_labels,
)

AMBIGUOUS = "__ambiguous__"
DROP = None

IDD_LABEL_MAP: dict[str, str | None] = {
    "person": "person",
    "rider": "person",
    "car": "car",
    "bus": "bus",
    "truck": "truck",
    "autorickshaw": "auto_rickshaw",
    "motorcycle": "motorcycle_scooter",
    "bicycle": "bicycle",
    "traffic light": "traffic_light",
    "caravan": "truck",
    "trailer": "truck",
    "vehicle fallback": AMBIGUOUS,
    "animal": AMBIGUOUS,
    "traffic sign": DROP,
    "train": DROP,
}

# Classes an annotator may assign when resolving an ambiguous IDD box.
RELABEL_TARGETS: dict[str, set[str]] = {
    "vehicle fallback": {
        "e_rickshaw", "tractor", "handcart", "cycle_rickshaw", "truck", "car", "bus",
        "auto_rickshaw", "motorcycle_scooter", "bicycle",
    },
    "animal": {"cow_buffalo", "dog"},
}


def normalize_label(raw: str) -> str:
    """'Vehicle_Fallback ' -> 'vehicle fallback'; 'auto-rickshaw' -> 'autorickshaw'."""
    s = raw.strip().lower().replace("_", " ").replace("-", " ")
    s = " ".join(s.split())
    aliases = {"auto rickshaw": "autorickshaw", "motorbike": "motorcycle",
               "trafficlight": "traffic light", "trafficsign": "traffic sign",
               "vehiclefallback": "vehicle fallback"}
    return aliases.get(s, s)


def map_idd_label(raw: str) -> str | None:
    """Return a Drishti class name, AMBIGUOUS, or None (drop)."""
    return IDD_LABEL_MAP.get(normalize_label(raw), DROP)


@dataclass
class VocObject:
    label: str
    xmin: float
    ymin: float
    xmax: float
    ymax: float


@dataclass
class VocAnnotation:
    width: int
    height: int
    objects: list[VocObject] = field(default_factory=list)


def parse_voc_xml(xml_text: str) -> VocAnnotation:
    """Parse one Pascal-VOC annotation. Width/height are 0 if <size> is missing."""
    root = ET.fromstring(xml_text)
    size = root.find("size")
    w = int(float(size.findtext("width", "0"))) if size is not None else 0
    h = int(float(size.findtext("height", "0"))) if size is not None else 0
    ann = VocAnnotation(width=w, height=h)
    for obj in root.iter("object"):
        bb = obj.find("bndbox")
        name = obj.findtext("name")
        if bb is None or name is None:
            continue
        ann.objects.append(VocObject(
            label=name,
            xmin=float(bb.findtext("xmin", "0")), ymin=float(bb.findtext("ymin", "0")),
            xmax=float(bb.findtext("xmax", "0")), ymax=float(bb.findtext("ymax", "0")),
        ))
    return ann


@dataclass
class ConvertResult:
    boxes: list[YoloBox]
    keep_image: bool
    ambiguous: list[tuple[int, VocObject]]  # (object index, object) still unresolved
    dropped_labels: Counter


def convert_annotation(
    ann: VocAnnotation,
    spec: ClassSpec,
    relabels: dict[int, str] | None = None,
    ambiguous_policy: str = "drop_image",
) -> ConvertResult:
    """Map one annotation's objects to YOLO boxes. ``relabels`` maps object index ->
    resolved Drishti class name or 'drop' (from the relabel CSV)."""
    if ambiguous_policy not in ("drop_image", "drop_box"):
        raise ValueError(f"unknown ambiguous policy {ambiguous_policy!r}")
    relabels = relabels or {}
    boxes: list[YoloBox] = []
    unresolved: list[tuple[int, VocObject]] = []
    dropped: Counter = Counter()
    for i, obj in enumerate(ann.objects):
        target = map_idd_label(obj.label)
        if target == AMBIGUOUS:
            resolved = relabels.get(i)
            if resolved is None:
                unresolved.append((i, obj))
                continue
            if resolved == "drop":
                dropped[normalize_label(obj.label)] += 1
                continue
            target = resolved
        if target is None:
            dropped[normalize_label(obj.label)] += 1
            continue
        yolo = voc_to_yolo(obj.xmin, obj.ymin, obj.xmax, obj.ymax, ann.width, ann.height)
        if yolo is None:
            dropped["<degenerate>"] += 1
            continue
        boxes.append((spec.id_of(target), *yolo))
    keep = not (unresolved and ambiguous_policy == "drop_image")
    return ConvertResult(boxes=boxes, keep_image=keep, ambiguous=unresolved,
                         dropped_labels=dropped)


def read_split_ids(split_file: Path) -> list[str]:
    ids = []
    for line in split_file.read_text(encoding="utf-8").splitlines():
        s = line.strip().replace("\\", "/")
        if s:
            ids.append(s[:-4] if s.endswith((".jpg", ".png", ".xml")) else s)
    return ids


def load_relabels(csv_path: Path, spec: ClassSpec) -> dict[str, dict[int, str]]:
    """relabel CSV -> {image_id: {object_index: resolved_class}}; blank rows ignored."""
    out: dict[str, dict[int, str]] = {}
    with open(csv_path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            resolved = (row.get("resolved_class") or "").strip()
            if not resolved:
                continue
            label = normalize_label(row["idd_label"])
            allowed = RELABEL_TARGETS.get(label, set())
            if resolved != "drop" and resolved not in allowed:
                raise ValueError(
                    f"{csv_path}: {row['image_id']}#{row['object_index']}: {resolved!r} is not "
                    f"a valid target for IDD {label!r} (allowed: {sorted(allowed)} or 'drop')")
            if resolved != "drop":
                spec.id_of(resolved)  # raises if classes.yaml lost the class
            out.setdefault(row["image_id"], {})[int(row["object_index"])] = resolved
    return out


RELABEL_FIELDS = ["image_id", "object_index", "idd_label", "xmin", "ymin", "xmax", "ymax",
                  "resolved_class"]


def find_image(images_root: Path, image_id: str) -> Path | None:
    for ext in (".jpg", ".png", ".jpeg"):
        p = images_root / f"{image_id}{ext}"
        if p.exists():
            return p
    return None


def image_size_fallback(path: Path) -> tuple[int, int]:
    try:
        from PIL import Image
    except ImportError as exc:  # pragma: no cover - depends on environment
        raise RuntimeError("annotation has no <size>; install Pillow to read it") from exc
    with Image.open(path) as im:
        return im.size


def convert_split(
    idd_root: Path, out: Path, split: str, spec: ClassSpec,
    relabels: dict[str, dict[int, str]], ambiguous_policy: str, file_mode: str,
    limit: int | None = None,
) -> tuple[Counter, Counter, list[dict]]:
    class_counts: Counter = Counter()
    stats: Counter = Counter()
    queue: list[dict] = []
    ids = read_split_ids(idd_root / f"{split}.txt")
    if limit:
        ids = ids[:limit]
    for image_id in ids:
        xml_path = idd_root / "Annotations" / f"{image_id}.xml"
        img_path = find_image(idd_root / "JPEGImages", image_id)
        if img_path is None:
            stats["missing_image"] += 1
            continue
        if not xml_path.exists():
            stats["missing_annotation"] += 1  # IDD has a few frames with no XML: skip them
            continue
        ann = parse_voc_xml(xml_path.read_text(encoding="utf-8"))
        if ann.width <= 0 or ann.height <= 0:
            ann.width, ann.height = image_size_fallback(img_path)
        res = convert_annotation(ann, spec, relabels.get(image_id), ambiguous_policy)
        stats.update({f"dropped:{k}": v for k, v in res.dropped_labels.items()})
        for idx, obj in res.ambiguous:
            queue.append({"image_id": image_id, "object_index": idx,
                          "idd_label": normalize_label(obj.label), "xmin": obj.xmin,
                          "ymin": obj.ymin, "xmax": obj.xmax, "ymax": obj.ymax,
                          "resolved_class": ""})
        if not res.keep_image:
            stats["skipped_ambiguous_image"] += 1
            continue
        dst_img = out / "images" / split / "idd" / f"{image_id}{img_path.suffix.lower()}"
        place_file(img_path, dst_img, file_mode)
        write_yolo_labels(out / "labels" / split / "idd" / f"{image_id}.txt", res.boxes)
        class_counts.update(spec.names[b[0]] for b in res.boxes)
        stats["images"] += 1
    return class_counts, stats, queue


def write_relabel_queue(path: Path, rows: Iterable[dict]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=RELABEL_FIELDS)
        w.writeheader()
        w.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--idd-root", type=Path, required=True, help="IDD_Detection directory")
    ap.add_argument("--out", type=Path, default=Path("datasets/idd_yolo"))
    ap.add_argument("--splits", nargs="+", default=["train", "val"])
    ap.add_argument("--ambiguous", choices=["drop_image", "drop_box"], default="drop_image")
    ap.add_argument("--relabel", type=Path, help="filled-in relabel_queue.csv")
    ap.add_argument("--file-mode", choices=["copy", "hardlink", "symlink"], default="hardlink")
    ap.add_argument("--limit", type=int, help="convert only the first N ids per split (smoke)")
    args = ap.parse_args(argv)

    spec = load_classes()
    relabels = load_relabels(args.relabel, spec) if args.relabel else {}
    report: dict = {"ambiguous_policy": args.ambiguous, "splits": {}}
    queue: list[dict] = []
    for split in args.splits:
        counts, stats, q = convert_split(args.idd_root, args.out, split, spec, relabels,
                                         args.ambiguous, args.file_mode, args.limit)
        queue += q
        report["splits"][split] = {"class_counts": dict(counts.most_common()),
                                   "stats": dict(stats)}
        print(f"[idd] {split}: {stats['images']} images, {sum(counts.values())} boxes, "
              f"{len(q)} ambiguous boxes queued")
    args.out.mkdir(parents=True, exist_ok=True)
    write_relabel_queue(args.out / "relabel_queue.csv", queue)
    (args.out / "idd_stats.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    write_data_yaml(args.out / "data.yaml", args.out, spec.names,
                    **{s: f"images/{s}" for s in args.splits})
    print(f"[idd] wrote {args.out / 'data.yaml'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
