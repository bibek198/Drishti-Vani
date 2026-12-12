from collections import Counter
from pathlib import Path

import pytest

import merge_datasets as md
from common import load_classes, read_yolo_labels, write_yolo_labels

SPEC = load_classes()


def item(key, group=None, stratum="s", boxes=()):
    return md.Item(key=key, source="custom", image=Path(f"{key}.jpg"), boxes=tuple(boxes),
                   group=group or key, stratum=stratum)


def test_coco_mapping_targets_are_real_classes():
    for target in md.COCO_LABEL_MAP.values():
        SPEC.id_of(target)


def test_rarest_class():
    freq = Counter({0: 1000, 15: 3})
    boxes = [(0, .5, .5, .1, .1), (15, .5, .5, .1, .1)]
    assert md.rarest_class(boxes, freq, SPEC.names) == "pothole"
    assert md.rarest_class([], freq, SPEC.names) == "background"


def test_split_is_deterministic_and_fractional():
    items = [item(f"img{i}", stratum=f"s{i % 3}") for i in range(300)]
    a = md.stratified_group_split(items, 0.2, seed=1)
    b = md.stratified_group_split(items, 0.2, seed=1)
    assert [i.key for i in a[1]] == [i.key for i in b[1]]
    assert len(a[1]) == 60 and len(a[0]) == 240
    assert Counter(i.stratum for i in a[1]) == {"s0": 20, "s1": 20, "s2": 20}


def test_groups_never_straddle_the_split():
    items = [item(f"clip{c}_f{f}", group=f"clip{c}") for c in range(20) for f in range(10)]
    train, val = md.stratified_group_split(items, 0.25, seed=0)
    assert {i.group for i in train}.isdisjoint({i.group for i in val})
    assert len({i.group for i in val}) == 5


def test_rare_strata_get_a_val_sample_but_keep_train():
    items = [item("a1", stratum="stairs_down"), item("a2", stratum="stairs_down"),
             item("solo", stratum="pothole")] + [item(f"c{i}", stratum="car") for i in range(50)]
    train, val = md.stratified_group_split(items, 0.1, seed=0)
    v = Counter(i.stratum for i in val)
    t = Counter(i.stratum for i in train)
    assert v["stairs_down"] == 1 and t["stairs_down"] == 1
    assert v["pothole"] == 0 and t["pothole"] == 1


def test_bad_val_frac():
    with pytest.raises(ValueError):
        md.stratified_group_split([], 1.0)


def test_stratum_fn_uses_meta_and_rarest():
    fn = md.make_stratum_fn(["rarest_class", "lighting"], {"x": {"lighting": "Night"}},
                            Counter({19: 1}), SPEC.names)
    assert fn("x", [(19, .5, .5, .1, .1)]) == "stairs_down|night"
    assert fn("y", []) == "background|unknown"


def coco_fixture():
    return {
        "categories": [{"id": 1, "name": "person"}, {"id": 62, "name": "chair"},
                       {"id": 77, "name": "cell phone"}, {"id": 17, "name": "cat"},
                       {"id": 3, "name": "car"}],
        "images": [{"id": i, "file_name": f"{i:012d}.jpg", "width": 100, "height": 100}
                   for i in range(1, 7)],
        "annotations": [
            {"image_id": 1, "category_id": 62, "bbox": [0, 0, 50, 50]},
            {"image_id": 1, "category_id": 1, "bbox": [50, 50, 50, 50]},
            {"image_id": 2, "category_id": 3, "bbox": [0, 0, 10, 10]},  # no seed class
            {"image_id": 3, "category_id": 17, "bbox": [0, 0, 10, 10]},  # unmapped only
            {"image_id": 4, "category_id": 77, "bbox": [0, 0, 10, 10]},
            {"image_id": 5, "category_id": 62, "bbox": [0, 0, 10, 10], "iscrowd": 1},
            {"image_id": 6, "category_id": 62, "bbox": [0, 0, 20, 20]},
        ],
    }


def test_coco_selection_and_conversion():
    items = md.coco_items(coco_fixture(), Path("coco"), SPEC, max_per_class=10)
    by_key = {i.key: i for i in items}
    assert set(by_key) == {"000000000001", "000000000004", "000000000006"}
    first = by_key["000000000001"]
    # Seed image keeps its person box too, so people are not learnt as background.
    assert sorted(b[0] for b in first.boxes) == sorted([SPEC.id_of("chair"),
                                                        SPEC.id_of("person")])
    assert by_key["000000000004"].boxes[0][0] == SPEC.id_of("phone")
    assert all(i.source == "coco" for i in items)


def test_coco_cap_per_class():
    items = md.coco_items(coco_fixture(), Path("coco"), SPEC, max_per_class=1)
    chairs = [i for i in items if any(b[0] == SPEC.id_of("chair") for b in i.boxes)]
    assert len(chairs) == 1


def test_end_to_end_merge(tmp_path):
    idd = tmp_path / "idd"
    for split, seq, n in (("train", "seqA", 3), ("val", "seqB", 2)):
        for f in range(n):
            rel = f"hq/{seq}/{f:06d}"
            img = idd / "images" / split / "idd" / f"{rel}.jpg"
            img.parent.mkdir(parents=True, exist_ok=True)
            img.write_bytes(b"x")
            write_yolo_labels(idd / "labels" / split / "idd" / f"{rel}.txt",
                              [(4, .5, .5, .2, .2)])
    custom = tmp_path / "custom"
    meta = ["image,scene,lighting,weather,sequence_id"]
    for c in range(10):
        for f in range(2):
            rel = f"walk{c}/{f}.jpg"
            (custom / "images" / rel).parent.mkdir(parents=True, exist_ok=True)
            (custom / "images" / rel).write_bytes(b"x")
            write_yolo_labels((custom / "labels" / rel).with_suffix(".txt"),
                              [(19 if c % 2 else 15, .5, .5, .3, .3)])
            meta.append(f"{rel},street,{'night' if c < 5 else 'day'},dry,walk{c}")
    (tmp_path / "meta.csv").write_text("\n".join(meta) + "\n")
    out = tmp_path / "merged"
    assert md.main(["--idd", str(idd), "--custom", str(custom), "--custom-meta",
                    str(tmp_path / "meta.csv"), "--val-frac", "0.3", "--out", str(out),
                    "--file-mode", "copy"]) == 0

    assert (out / "images" / "train" / "idd" / "hq/seqA/000000.jpg").exists()
    assert (out / "images" / "val" / "idd" / "hq/seqB/000001.jpg").exists()
    assert read_yolo_labels(out / "labels" / "val" / "idd" / "hq/seqB/000001.txt")[0][0] == 4
    val_custom = list((out / "images" / "val" / "custom").rglob("*.jpg"))
    train_custom = list((out / "images" / "train" / "custom").rglob("*.jpg"))
    assert len(val_custom) + len(train_custom) == 20 and val_custom
    # Whole walks move together.
    val_walks = {p.parent.name for p in val_custom}
    assert val_walks.isdisjoint({p.parent.name for p in train_custom})
    text = (out / "data.yaml").read_text()
    assert "val: images/val" in text and "test: images/val/custom" in text
