import pytest

import eval as ev
import export as ex
import train as tr
from common import load_classes

SPEC = load_classes()


# ── train ──

def test_parse_overrides_types():
    assert tr.parse_overrides(["epochs=10", "cos_lr=false", "lr0=0.005", "device=0,1"]) == {
        "epochs": 10, "cos_lr": False, "lr0": 0.005, "device": "0,1"}
    with pytest.raises(ValueError):
        tr.parse_overrides(["oops"])


def test_build_train_args_defaults_and_overrides():
    args = tr.build_train_args("d.yaml", "runs", "india", "0", {"epochs": 3})
    assert args["imgsz"] == 640 and args["epochs"] == 3 and args["device"] == "0"
    assert args["data"] == "d.yaml" and args["fliplr"] == 0.5


class FakeYOLO:
    loaded = []

    def __init__(self, weights):
        if weights == "yolo11n.pt":
            raise KeyError("C3k2")  # what an old ultralytics raises for YOLO11
        FakeYOLO.loaded.append(weights)
        self.weights = weights

    def train(self, **kw):
        return kw


def test_auto_arch_falls_back_to_yolov8n():
    arch, result = tr.train("auto", {"name": "india", "epochs": 1}, yolo_cls=FakeYOLO)
    assert arch == "yolov8n" and result["name"] == "india_yolov8n"


def test_explicit_yolo11n_does_not_silently_fall_back():
    with pytest.raises(RuntimeError, match="yolo11n"):
        tr.train("yolo11n", {"name": "x"}, yolo_cls=FakeYOLO)


def test_street_albumentations_when_available():
    pytest.importorskip("albumentations")
    assert len(tr.street_albumentations()) >= 6


# ── export ──

def test_calibration_is_stratified_and_deterministic():
    pool = [(f"day{i}.jpg", "day") for i in range(100)] + [("night0.jpg", "night"),
                                                         ("night1.jpg", "night")]
    picked = ex.select_calibration_images(pool, 10, seed=3)
    assert len(picked) == 10 and len(set(picked)) == 10
    assert {"night0.jpg", "night1.jpg"} <= set(picked)
    assert picked == ex.select_calibration_images(pool, 10, seed=3)
    assert len(ex.select_calibration_images(pool, 1000)) == 102


def test_pick_tflite_prefers_int8(tmp_path):
    d = tmp_path / "best_saved_model"
    d.mkdir()
    for n in ("best_float32.tflite", "best_full_integer_quant.tflite", "best_int8.tflite"):
        (d / n).write_bytes(b"")
    assert ex.pick_tflite(d / "best_int8.tflite").name == "best_int8.tflite"
    (d / "best_int8.tflite").unlink()
    assert ex.pick_tflite(d).name == "best_full_integer_quant.tflite"


def test_web_metadata(tmp_path):
    import json
    ex.write_web_metadata(tmp_path, SPEC.names, 640, "best")
    assert json.loads((tmp_path / "classes.json").read_text())[4] == "auto_rickshaw"
    assert json.loads((tmp_path / "model_meta.json").read_text())["numClasses"] == SPEC.nc


# ── eval ──

AUTO = SPEC.id_of("auto_rickshaw")
CAR = SPEC.id_of("car")


def test_iou():
    assert ev.iou((0, 0, 2, 2), (1, 1, 3, 3)) == pytest.approx(1 / 7)
    assert ev.iou((0, 0, 1, 1), (2, 2, 3, 3)) == 0


def test_match_image_class_aware_and_one_to_one():
    gts = [(AUTO, 0, 0, 1, 1), (AUTO, 2, 2, 3, 3)]
    preds = [(AUTO, 0.9, 0, 0, 1, 1), (AUTO, 0.8, 0.05, 0, 1, 1),  # duplicate on gt0
             (CAR, 0.9, 2, 2, 3, 3)]  # right place, wrong class
    tp, n = ev.match_image(gts, preds)
    assert tp[AUTO] == 1 and n[AUTO] == 2


def test_recall_respects_deploy_conf():
    pairs = [([(AUTO, 0, 0, 1, 1)], [(AUTO, 0.30, 0, 0, 1, 1)]),
             ([(AUTO, 0, 0, 1, 1)], [(AUTO, 0.90, 0, 0, 1, 1)])]
    assert ev.per_class_recall(pairs, 0.5, 0.35) == {AUTO: (0.5, 2)}
    assert ev.per_class_recall(pairs, 0.5, 0.25) == {AUTO: (1.0, 2)}


def test_acceptance_pass_fail():
    crit = SPEC.acceptance
    ok = ev.evaluate_acceptance(0.74, {"auto_rickshaw": (0.93, 400)}, crit,
                                {"mean_ms": 80, "fps": 12.5, "source": "benchmark_model"})
    assert ok["passed"]
    low_recall = ev.evaluate_acceptance(0.74, {"auto_rickshaw": (0.85, 400)}, crit)
    assert not low_recall["passed"]
    missing = ev.evaluate_acceptance(0.74, {}, crit)
    assert not missing["passed"]  # no auto-rickshaw GT means the gate is unproven
    slow = ev.evaluate_acceptance(0.74, {"auto_rickshaw": (0.95, 9)}, crit,
                                  {"mean_ms": 150, "fps": 6.6, "source": "benchmark_model"})
    assert not slow["passed"]
    host = ev.evaluate_acceptance(0.74, {"auto_rickshaw": (0.95, 9)}, crit,
                                  {"mean_ms": 150, "fps": 6.6, "source": "host_tflite"})
    assert host["passed"]  # host timing is informational only


def test_parse_benchmark_model_output():
    text = ("INFO: Inference timings in us: Init: 31245, First inference: 160231, "
            "Warmup (avg): 98123.4, Inference (avg): 84512.7\n")
    r = ev.parse_benchmark_model_output(text)
    assert r["mean_ms"] == pytest.approx(84.5127) and r["fps"] == pytest.approx(11.83, 0.01)
    with pytest.raises(ValueError):
        ev.parse_benchmark_model_output("nothing here")


def test_benchmark_callable_with_fake_clock():
    ticks = iter([x / 1000 for x in range(0, 200, 5)])  # 5 ms per read
    stats = ev.benchmark_callable(lambda: None, warmup=1, runs=4, clock=lambda: next(ticks))
    assert stats["mean_ms"] == pytest.approx(5.0) and stats["fps"] == pytest.approx(200)


def test_markdown_report_renders():
    crit = SPEC.acceptance
    report = {"weights": "w.pt", "split": "val", "acceptance":
              ev.evaluate_acceptance(0.7, {"auto_rickshaw": (0.9, 10)}, crit),
              "per_class": {"auto_rickshaw": {"ap50": 0.8, "recall": 0.9, "n_gt": 10}}}
    md = ev.render_markdown(report, SPEC)
    assert "PASS" in md and "| auto_rickshaw | vehicle | 0.800 | 0.900 | 10 |" in md
