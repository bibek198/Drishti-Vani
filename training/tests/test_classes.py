import pytest

from common import load_classes

DOC_CLASSES = (
    "person car bus truck auto_rickshaw e_rickshaw motorcycle_scooter bicycle cycle_rickshaw "
    "tractor handcart cow_buffalo dog pole bollard pothole open_drain_manhole speed_breaker "
    "stairs_up stairs_down kerb_drop water_logging debris low_branch_wire signboard_low door "
    "chair table sofa bed bottle glass_cup plate phone keys spectacles bag medicine_strip "
    "currency_note coin"
).split()


def test_doc_classes_keep_their_stable_ids():
    spec = load_classes()
    assert spec.names[: len(DOC_CLASSES)] == DOC_CLASSES
    assert spec.id_of("auto_rickshaw") == 4


def test_every_class_in_exactly_one_group():
    spec = load_classes()
    seen = [n for members in spec.groups.values() for n in members]
    assert sorted(seen) == sorted(spec.names)
    assert len(seen) == len(set(seen))


def test_acceptance_matches_doc():
    acc = load_classes().acceptance
    assert acc["map50_min"] == 0.70
    assert acc["recall_min"]["auto_rickshaw"] == 0.90
    assert acc["latency_ms_max"] == 120 and acc["fps_min"] == 10


def test_rejects_gappy_ids(tmp_path):
    p = tmp_path / "c.yaml"
    p.write_text("names:\n  0: a\n  2: b\n")
    with pytest.raises(ValueError, match="contiguous"):
        load_classes(p)


def test_unknown_class_raises():
    with pytest.raises(KeyError):
        load_classes().id_of("spaceship")
