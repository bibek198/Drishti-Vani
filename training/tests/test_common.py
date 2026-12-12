import pytest

from common import coco_to_yolo, read_yolo_labels, voc_to_yolo, write_yolo_labels


def test_voc_to_yolo_basic():
    assert voc_to_yolo(100, 50, 300, 250, 400, 500) == pytest.approx((0.5, 0.3, 0.5, 0.4))


def test_voc_to_yolo_clips_and_orders_corners():
    # Box overhanging the right/bottom edge, corners given swapped.
    assert voc_to_yolo(500, 600, 300, 400, 400, 500) == pytest.approx((0.875, 0.9, 0.25, 0.2))


def test_degenerate_box_dropped():
    assert voc_to_yolo(10, 10, 11, 50, 100, 100) is None
    assert voc_to_yolo(-50, 0, -10, 40, 100, 100) is None  # fully outside


def test_coco_to_yolo():
    assert coco_to_yolo([0, 0, 64, 48], 640, 480) == pytest.approx((0.05, 0.05, 0.1, 0.1))


def test_label_roundtrip(tmp_path):
    p = tmp_path / "x" / "a.txt"
    write_yolo_labels(p, [(4, 0.5, 0.25, 0.1, 0.2)])
    assert read_yolo_labels(p) == [(4, 0.5, 0.25, 0.1, 0.2)]
    write_yolo_labels(p, [])
    assert p.read_text() == "" and read_yolo_labels(p) == []
