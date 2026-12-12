import csv

import pytest

import convert_idd as ci
from common import load_classes, read_yolo_labels

SPEC = load_classes()


def voc(objects, w=1920, h=1080, size=True):
    objs = "".join(
        f"<object><name>{n}</name><bndbox><xmin>{a}</xmin><ymin>{b}</ymin>"
        f"<xmax>{c}</xmax><ymax>{d}</ymax></bndbox></object>"
        for n, (a, b, c, d) in objects
    )
    sz = f"<size><width>{w}</width><height>{h}</height><depth>3</depth></size>" if size else ""
    return f"<annotation><filename>x.jpg</filename>{sz}{objs}</annotation>"


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("autorickshaw", "auto_rickshaw"),
        ("Auto-Rickshaw", "auto_rickshaw"),
        ("motorcycle", "motorcycle_scooter"),
        ("rider", "person"),
        ("vehicle fallback", ci.AMBIGUOUS),
        ("vehicle_fallback", ci.AMBIGUOUS),
        ("animal", ci.AMBIGUOUS),
        ("traffic sign", None),
        ("traffic light", "traffic_light"),
        ("caravan", "truck"),
        ("trailer", "truck"),
        ("train", None),
        ("billboard", None),
    ],
)
def test_label_mapping(raw, expected):
    assert ci.map_idd_label(raw) == expected


def test_every_mapping_target_is_a_real_class():
    for target in ci.IDD_LABEL_MAP.values():
        if target not in (None, ci.AMBIGUOUS):
            SPEC.id_of(target)
    for targets in ci.RELABEL_TARGETS.values():
        for t in targets:
            SPEC.id_of(t)


def test_parse_voc():
    ann = ci.parse_voc_xml(voc([("car", (10, 20, 110, 220))], 640, 480))
    assert (ann.width, ann.height) == (640, 480)
    assert ann.objects[0].label == "car" and ann.objects[0].xmax == 110


def test_parse_voc_without_size():
    ann = ci.parse_voc_xml(voc([("car", (1, 2, 3, 4))], size=False))
    assert (ann.width, ann.height) == (0, 0)


def test_convert_maps_and_drops():
    ann = ci.parse_voc_xml(voc([
        ("autorickshaw", (0, 0, 192, 108)),
        ("traffic sign", (5, 5, 50, 50)),
        ("car", (100, 100, 100.5, 300)),  # degenerate
    ]))
    res = ci.convert_annotation(ann, SPEC)
    assert res.keep_image
    assert [b[0] for b in res.boxes] == [SPEC.id_of("auto_rickshaw")]
    assert res.boxes[0][1:] == pytest.approx((0.05, 0.05, 0.1, 0.1))
    assert res.dropped_labels == {"traffic sign": 1, "<degenerate>": 1}


def test_ambiguous_drop_image_vs_drop_box():
    ann = ci.parse_voc_xml(voc([("car", (0, 0, 100, 100)), ("animal", (200, 200, 400, 400))]))
    strict = ci.convert_annotation(ann, SPEC, ambiguous_policy="drop_image")
    assert not strict.keep_image and len(strict.ambiguous) == 1
    loose = ci.convert_annotation(ann, SPEC, ambiguous_policy="drop_box")
    assert loose.keep_image and [b[0] for b in loose.boxes] == [SPEC.id_of("car")]


def test_relabel_resolves_ambiguous():
    ann = ci.parse_voc_xml(voc([("animal", (0, 0, 100, 100)),
                                ("vehicle fallback", (0, 0, 50, 50))]))
    res = ci.convert_annotation(ann, SPEC, relabels={0: "cow_buffalo", 1: "drop"})
    assert res.keep_image and not res.ambiguous
    assert [b[0] for b in res.boxes] == [SPEC.id_of("cow_buffalo")]


def test_load_relabels_validates_targets(tmp_path):
    p = tmp_path / "q.csv"
    rows = [
        {"image_id": "a/b/1", "object_index": 0, "idd_label": "animal", "resolved_class": "dog"},
        {"image_id": "a/b/1", "object_index": 1, "idd_label": "vehicle fallback",
         "resolved_class": ""},
    ]
    with open(p, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=ci.RELABEL_FIELDS)
        w.writeheader()
        w.writerows(rows)
    assert ci.load_relabels(p, SPEC) == {"a/b/1": {0: "dog"}}

    rows[0]["resolved_class"] = "tractor"  # an animal cannot become a tractor
    with open(p, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=ci.RELABEL_FIELDS)
        w.writeheader()
        w.writerows(rows)
    with pytest.raises(ValueError, match="not a valid target"):
        ci.load_relabels(p, SPEC)


def test_end_to_end_tiny_idd_tree(tmp_path):
    root = tmp_path / "IDD_Detection"
    ids = {"train": ["hq/frontFar/seq1/000001", "hq/frontFar/seq1/000002"],
           "val": ["hq/frontFar/seq9/000001"]}
    objects = {
        "hq/frontFar/seq1/000001": [("autorickshaw", (0, 0, 960, 540))],
        "hq/frontFar/seq1/000002": [("animal", (0, 0, 10, 10))],  # skipped (ambiguous)
        "hq/frontFar/seq9/000001": [("bus", (960, 540, 1920, 1080))],
    }
    root.mkdir()
    for split, lst in ids.items():
        (root / f"{split}.txt").write_text("\n".join(lst) + "\n")
        for i in lst:
            (root / "Annotations" / i).parent.mkdir(parents=True, exist_ok=True)
            (root / "Annotations" / f"{i}.xml").write_text(voc(objects[i]))
            (root / "JPEGImages" / i).parent.mkdir(parents=True, exist_ok=True)
            (root / "JPEGImages" / f"{i}.jpg").write_bytes(b"\xff\xd8fakejpeg")
    out = tmp_path / "out"
    assert ci.main(["--idd-root", str(root), "--out", str(out), "--file-mode", "copy"]) == 0

    lbl = out / "labels" / "train" / "idd" / "hq/frontFar/seq1/000001.txt"
    assert read_yolo_labels(lbl) == [(SPEC.id_of("auto_rickshaw"), 0.25, 0.25, 0.5, 0.5)]
    assert (out / "images" / "train" / "idd" / "hq/frontFar/seq1/000001.jpg").exists()
    assert not (out / "labels" / "train" / "idd" / "hq/frontFar/seq1/000002.txt").exists()
    assert (out / "labels" / "val" / "idd" / "hq/frontFar/seq9/000001.txt").exists()
    queue = list(csv.DictReader(open(out / "relabel_queue.csv")))
    assert [(q["image_id"], q["idd_label"]) for q in queue] == [
        ("hq/frontFar/seq1/000002", "animal")]
    assert "nc: 59" in (out / "data.yaml").read_text()
