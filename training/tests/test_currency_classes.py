from pathlib import Path

from common import load_classes

CURRENCY_YAML = Path(__file__).resolve().parents[1] / "currency" / "classes.yaml"


def test_currency_classes_load_and_cover_every_denomination():
    spec = load_classes(CURRENCY_YAML)
    names = set(spec.names)
    for d in (10, 20, 50, 100, 200, 500, 2000):
        assert {f"note_{d}_new_front", f"note_{d}_new_back"} <= names
    for d in (1, 2, 5, 10, 20):
        assert {f"coin_{d}_new_front", f"coin_{d}_new_back"} <= names
    assert {"toy_note", "demonetised_1000", "background"} <= names


def test_every_currency_class_in_exactly_one_group():
    spec = load_classes(CURRENCY_YAML)
    seen = [n for members in spec.groups.values() for n in members]
    assert sorted(seen) == sorted(spec.names)
    assert spec.acceptance["denomination_top1_min"] == 0.98
