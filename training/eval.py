#!/usr/bin/env python3
"""Evaluate a trained detector against the Phase 2 acceptance criteria.

    python eval.py --weights runs/drishti/india_yolo11n/weights/best.pt \
                   --data datasets/drishti_v1/data.yaml [--split val|test] \
                   [--tflite exports/v1/drishti_yolo_int8.tflite] \
                   [--device-log benchmark_model_output.txt] \
                   [--latency-cmd "adb shell /data/local/tmp/benchmark_model --graph=... "]

Metrics
  * mAP50 (all classes) and per-class AP50 from ultralytics' validator.
  * Per-class recall at the DEPLOYMENT confidence (classes.yaml acceptance.deploy_conf) and
    IoU 0.5, computed here by greedy matching. The ultralytics recall is reported at its
    max-F1 threshold, which is not the threshold the app runs at, so it is not used for gating.
  * Latency: optional. --tflite times the int8 model on this host (a smoke number only);
    --device-log / --latency-cmd parse TFLite ``benchmark_model`` output from the ₹12k
    reference phone, which is what the < 120 ms / ≥ 10 FPS gate is meant for.

Writes eval_report.json and eval_report.md next to the weights (or --out) and exits 1 if any
measured criterion fails.
"""

from __future__ import annotations

import argparse
import json
import re
import shlex
import statistics
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import ClassSpec, load_classes  # noqa: E402

# (class_id, x1, y1, x2, y2) and (class_id, score, x1, y1, x2, y2), any consistent units.
GtBox = tuple[int, float, float, float, float]
PredBox = tuple[int, float, float, float, float, float]


def iou(a: Sequence[float], b: Sequence[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def match_image(
    gts: Sequence[GtBox], preds: Sequence[PredBox], iou_thr: float = 0.5, conf: float = 0.0
) -> tuple[Counter, Counter]:
    """Greedy class-aware matching for one image. Returns (true positives, gt counts) per
    class. Predictions are taken highest score first; each GT matches at most once."""
    tp: Counter = Counter()
    n_gt: Counter = Counter(g[0] for g in gts)
    used = [False] * len(gts)
    for p in sorted((p for p in preds if p[1] >= conf), key=lambda p: -p[1]):
        best, best_iou = -1, iou_thr
        for gi, g in enumerate(gts):
            if used[gi] or g[0] != p[0]:
                continue
            v = iou(p[2:], g[1:])
            if v >= best_iou:
                best, best_iou = gi, v
        if best >= 0:
            used[best] = True
            tp[p[0]] += 1
    return tp, n_gt


def per_class_recall(
    pairs: Iterable[tuple[Sequence[GtBox], Sequence[PredBox]]], iou_thr: float, conf: float
) -> dict[int, tuple[float, int]]:
    """{class_id: (recall, n_gt)} over a dataset of (gts, preds) pairs."""
    tp: Counter = Counter()
    n: Counter = Counter()
    for gts, preds in pairs:
        t, g = match_image(gts, preds, iou_thr, conf)
        tp.update(t)
        n.update(g)
    return {c: (tp[c] / n[c], n[c]) for c in sorted(n) if n[c] > 0}


def yolo_to_xyxy(cx: float, cy: float, w: float, h: float) -> tuple[float, float, float, float]:
    return (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)


# ─────────────────────────────── latency ───────────────────────────────


def benchmark_callable(fn: Callable[[], Any], warmup: int = 5, runs: int = 50,
                       clock: Callable[[], float] = time.perf_counter) -> dict[str, float]:
    """Latency hook: time ``fn`` and return mean/p50/p90 in ms and the implied FPS."""
    for _ in range(warmup):
        fn()
    samples = []
    for _ in range(runs):
        t0 = clock()
        fn()
        samples.append((clock() - t0) * 1000.0)
    samples.sort()
    p90 = samples[min(len(samples) - 1, int(round(0.9 * (len(samples) - 1))))]
    mean = statistics.fmean(samples)
    return {"mean_ms": mean, "p50_ms": statistics.median(samples), "p90_ms": p90,
            "fps": 1000.0 / mean if mean > 0 else float("inf"), "runs": runs}


_BENCH_AVG = re.compile(r"Inference \(avg\):\s*([\d.e+]+)")
_BENCH_US = re.compile(r"Inference timings in us:.*?Inference \(avg\):\s*([\d.e+]+)", re.S)


def parse_benchmark_model_output(text: str) -> dict[str, float]:
    """Parse TFLite/LiteRT ``benchmark_model`` stdout (timings are in microseconds)."""
    m = _BENCH_US.search(text) or _BENCH_AVG.search(text)
    if not m:
        raise ValueError("no 'Inference (avg)' line in benchmark_model output")
    mean_ms = float(m.group(1)) / 1000.0
    return {"mean_ms": mean_ms, "fps": 1000.0 / mean_ms, "source": "benchmark_model"}


def host_tflite_benchmark(path: Path, runs: int = 50) -> dict[str, float]:
    """Times the .tflite on this machine. Not the acceptance number (that is the phone)."""
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        try:
            from tflite_runtime.interpreter import Interpreter  # type: ignore[no-redef]
        except ImportError:
            from tensorflow.lite import Interpreter  # type: ignore[no-redef]
    import numpy as np

    interp = Interpreter(model_path=str(path), num_threads=4)
    interp.allocate_tensors()
    inp = interp.get_input_details()[0]
    interp.set_tensor(inp["index"], np.zeros(inp["shape"], dtype=inp["dtype"]))
    stats = benchmark_callable(interp.invoke, warmup=5, runs=runs)
    stats["source"] = "host_tflite"
    return stats


# ─────────────────────────────── acceptance ───────────────────────────────


def evaluate_acceptance(
    map50: float, recalls: dict[str, tuple[float, int]], criteria: dict,
    latency: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the pass/fail report. Latency checks only gate when measured on a device
    (benchmark_model); host numbers are reported but marked informational."""
    checks = [{"name": "mAP50", "value": map50, "threshold": f">= {criteria['map50_min']}",
               "passed": map50 >= criteria["map50_min"]}]
    for cls, min_r in (criteria.get("recall_min") or {}).items():
        r = recalls.get(cls)
        checks.append({
            "name": f"recall[{cls}]@conf{criteria.get('deploy_conf', 0)}",
            "value": None if r is None else r[0], "n_gt": 0 if r is None else r[1],
            "threshold": f">= {min_r}",
            # No ground truth for a gated class is a failure: the gate cannot be shown to hold.
            "passed": r is not None and r[0] >= min_r,
        })
    if latency:
        gating = latency.get("source") == "benchmark_model"
        for name, value, ok in (
            ("latency_ms", latency["mean_ms"], latency["mean_ms"] < criteria["latency_ms_max"]),
            ("fps", latency["fps"], latency["fps"] >= criteria["fps_min"]),
        ):
            thr = (f"< {criteria['latency_ms_max']}" if name == "latency_ms"
                   else f">= {criteria['fps_min']}")
            checks.append({"name": name, "value": value, "threshold": thr,
                           "passed": ok if gating else None,
                           "note": None if gating else f"informational ({latency['source']})"})
    else:
        checks.append({"name": "latency_ms", "value": None,
                       "threshold": f"< {criteria['latency_ms_max']}", "passed": None,
                       "note": "not measured: run benchmark_model on the reference phone"})
    gated = [c for c in checks if c["passed"] is not None]
    return {"passed": all(c["passed"] for c in gated), "checks": checks}


def render_markdown(report: dict[str, Any], spec: ClassSpec) -> str:
    lines = [f"# Drishti detector evaluation: {'PASS' if report['acceptance']['passed'] else 'FAIL'}",
             "", f"- weights: `{report['weights']}`", f"- split: `{report['split']}`", "",
             "| check | value | threshold | result |", "|---|---|---|---|"]
    for c in report["acceptance"]["checks"]:
        v = "n/a" if c["value"] is None else f"{c['value']:.3f}"
        res = {True: "PASS", False: "FAIL", None: c.get("note") or "-"}[c["passed"]]
        lines.append(f"| {c['name']} | {v} | {c['threshold']} | {res} |")
    lines += ["", "| class | group | AP50 | recall@deploy | GT boxes |", "|---|---|---|---|---|"]
    for name in spec.names:
        pc = report["per_class"].get(name)
        if not pc:
            continue
        ap = "n/a" if pc.get("ap50") is None else f"{pc['ap50']:.3f}"
        rc = "n/a" if pc.get("recall") is None else f"{pc['recall']:.3f}"
        lines.append(f"| {name} | {spec.group_of(name) or '-'} | {ap} | {rc} | {pc.get('n_gt', 0)} |")
    return "\n".join(lines) + "\n"


# ─────────────────────────────── running ───────────────────────────────


def ultralytics_metrics(model: Any, data: str, split: str, imgsz: int, batch: int,
                        names: Sequence[str]) -> tuple[float, dict[str, float]]:
    metrics = model.val(data=data, split=split, imgsz=imgsz, batch=batch, conf=0.001, iou=0.6,
                        plots=False)
    box = metrics.box
    ap50 = {}
    for i, c in enumerate(box.ap_class_index):
        ap50[names[int(c)]] = float(box.ap50[i])
    return float(box.map50), ap50


def iter_prediction_pairs(model: Any, image_paths: Sequence[Path], imgsz: int, conf: float):
    """Yields (gts, preds) per image in normalised xyxy, labels read from the YOLO tree."""
    from common import read_yolo_labels

    # Ultralytics decodes a whole list source into memory up front, even with stream=True,
    # so feed it in chunks (7k full-HD IDD frames exhaust RAM otherwise).
    chunk = 64
    results = (res for i in range(0, len(image_paths), chunk)
               for res in model.predict([str(p) for p in image_paths[i:i + chunk]],
                                        imgsz=imgsz, conf=conf, stream=True, verbose=False))
    for res in results:
        img = Path(res.path)
        parts = list(img.parts)
        idx = len(parts) - 1 - parts[::-1].index("images")
        parts[idx] = "labels"
        gts = [(b[0], *yolo_to_xyxy(*b[1:])) for b in
               read_yolo_labels(Path(*parts).with_suffix(".txt"))]
        boxes = res.boxes
        xyxyn = boxes.xyxyn.tolist()
        preds = [(int(c), float(s), *xy) for c, s, xy in
                 zip(boxes.cls.tolist(), boxes.conf.tolist(), xyxyn)]
        yield gts, preds


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--weights", required=True, type=Path)
    ap.add_argument("--data", required=True)
    ap.add_argument("--split", default="val", help="val = held-out Indian set; test = eye-level")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--tflite", type=Path, help="time this .tflite on the host (informational)")
    ap.add_argument("--device-log", type=Path, help="saved benchmark_model output from the phone")
    ap.add_argument("--latency-cmd", help="command printing benchmark_model output (e.g. adb)")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)

    import yaml
    from ultralytics import YOLO

    from common import iter_images

    spec = load_classes()
    crit = spec.acceptance
    model = YOLO(str(args.weights))
    map50, ap50 = ultralytics_metrics(model, args.data, args.split, args.imgsz, args.batch,
                                      spec.names)

    data = yaml.safe_load(Path(args.data).read_text(encoding="utf-8"))
    split_dir = Path(data.get("path", Path(args.data).parent)) / data[args.split]
    images = list(iter_images(split_dir))
    rec = per_class_recall(iter_prediction_pairs(model, images, args.imgsz, crit["deploy_conf"]),
                           0.5, crit["deploy_conf"])
    recalls = {spec.names[c]: v for c, v in rec.items()}

    latency = None
    if args.latency_cmd:
        out = subprocess.run(shlex.split(args.latency_cmd), capture_output=True, text=True,
                             check=True).stdout
        latency = parse_benchmark_model_output(out)
    elif args.device_log:
        latency = parse_benchmark_model_output(args.device_log.read_text(encoding="utf-8"))
    elif args.tflite:
        latency = host_tflite_benchmark(args.tflite)

    report = {
        "weights": str(args.weights), "split": args.split, "map50": map50, "latency": latency,
        "per_class": {n: {"ap50": ap50.get(n), "recall": recalls.get(n, (None, 0))[0],
                          "n_gt": recalls.get(n, (None, 0))[1]} for n in spec.names},
        "acceptance": evaluate_acceptance(map50, recalls, crit, latency),
    }
    out_dir = args.out or args.weights.parent.parent
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "eval_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    md = render_markdown(report, spec)
    (out_dir / "eval_report.md").write_text(md, encoding="utf-8")
    print(md)
    return 0 if report["acceptance"]["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
