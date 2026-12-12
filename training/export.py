#!/usr/bin/env python3
"""Export trained weights for the two runtimes.

  Android : int8 LiteRT (TFLite), calibrated on a representative, scene-stratified sample of
            the training set (day/night/rain, streets/homes/stations).
  Web     : TF.js graph model (model.json + shards) for src/engine/vision/yoloDetector.ts.

    python export.py --weights runs/drishti/india_yolo11n/weights/best.pt \
                     --data datasets/drishti_v1/data.yaml --out exports/v1 \
                     [--web-out ../public/models/drishti-yolo]

Both exports keep the raw head (nms=False): output [1, 4 + nc, 8400] with xywh boxes.
The web loader does letterboxing, decoding and class-wise NMS itself. Note: ultralytics
normalises TFLite box coordinates to [0, 1] while TF.js boxes are in input pixels; the web
loader auto-detects either.

Outputs in --out:
  drishti_yolo_int8.tflite   labels.txt       (Android: copy both into app assets)
  web_model/model.json …     web_model/classes.json   web_model/model_meta.json
  calibration.txt            export_report.json
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import shutil
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

import yaml  # noqa: E402

from common import iter_images, load_classes  # noqa: E402


def select_calibration_images(
    images: Sequence[tuple[str, str]], n: int, seed: int = 0
) -> list[str]:
    """Pick ``n`` images round-robin across strata so rare conditions (night, rain, stairs)
    are represented in the int8 activation ranges. ``images`` = [(path, stratum), …]."""
    by_stratum: dict[str, list[str]] = defaultdict(list)
    for path, stratum in images:
        by_stratum[stratum].append(path)
    rng = random.Random(seed)
    queues = []
    for s in sorted(by_stratum):
        paths = sorted(by_stratum[s])
        rng.shuffle(paths)
        queues.append(paths)
    out: list[str] = []
    while len(out) < n and any(queues):
        for q in queues:
            if q and len(out) < n:
                out.append(q.pop())
    return out


def calibration_pool(data_yaml: Path) -> list[tuple[str, str]]:
    """Training images with strata from manifest.csv (merge_datasets.py) when present,
    otherwise the immediate source folder (idd / custom / coco) as the stratum."""
    data = yaml.safe_load(data_yaml.read_text(encoding="utf-8"))
    root = Path(data.get("path") or data_yaml.parent)
    manifest = root / "manifest.csv"
    if manifest.exists():
        with open(manifest, newline="", encoding="utf-8") as f:
            return [(str(root / r["path"]), f"{r['source']}|{r['stratum']}")
                    for r in csv.DictReader(f) if r["split"] == "train"]
    train_dir = root / data["train"]
    return [(str(p), p.relative_to(train_dir).parts[0]) for p in iter_images(train_dir)]


def write_calibration_yaml(out: Path, images: Sequence[str], names: Sequence[str]) -> Path:
    """Ultralytics reads int8 calibration images from the data yaml's val split; point both
    splits at a txt list of the chosen images."""
    lst = out / "calibration.txt"
    lst.write_text("\n".join(str(Path(p).resolve()) for p in images) + "\n", encoding="utf-8")
    cfg = out / "calibration.yaml"
    cfg.write_text(yaml.safe_dump({
        "path": str(out.resolve()), "train": str(lst.resolve()), "val": str(lst.resolve()),
        "nc": len(names), "names": {i: n for i, n in enumerate(names)},
    }, sort_keys=False), encoding="utf-8")
    return cfg


def pick_tflite(export_path: Path) -> Path:
    """Ultralytics writes several .tflite files into <name>_saved_model/. Prefer the int8
    model with float32 I/O (works with XNNPACK, NNAPI and GPU delegates unchanged)."""
    folder = export_path if export_path.is_dir() else export_path.parent
    files = sorted(folder.glob("*.tflite"))
    for suffix in ("_int8.tflite", "_full_integer_quant.tflite"):
        for f in files:
            if f.name.endswith(suffix):
                return f
    if export_path.suffix == ".tflite" and export_path.exists():
        return export_path
    raise FileNotFoundError(f"no int8 .tflite found in {folder}")


def write_web_metadata(web_dir: Path, names: Sequence[str], imgsz: int, arch: str) -> None:
    (web_dir / "classes.json").write_text(json.dumps(list(names), indent=2), encoding="utf-8")
    (web_dir / "model_meta.json").write_text(json.dumps({
        "format": "yolo-tfjs-graph", "arch": arch, "inputSize": imgsz, "inputLayout": "NHWC",
        "inputRange": [0, 1], "output": "[1, 4 + nc, N] xywh (no NMS)",
        "letterboxPad": 114, "numClasses": len(names),
    }, indent=2), encoding="utf-8")


ONNX2TF_SAMPLE = "calibration_image_sample_data_20x128x128x3_float32.npy"


def write_onnx2tf_sample(work: Path, pool: Sequence[str], seed: int = 0) -> None:
    """onnx2tf validates its conversion on a sample batch it downloads from GitHub; that
    download is fragile, and it uses a local copy in the working directory when present.
    Build one from real training images (20 x 128 x 128 x 3 float32 in [0, 1])."""
    import numpy as np
    from PIL import Image

    paths = list(pool)
    random.Random(seed).shuffle(paths)
    batch = [np.asarray(Image.open(p).convert("RGB").resize((128, 128)), dtype=np.float32)
             / 255.0 for p in paths[:20]]
    np.save(work / ONNX2TF_SAMPLE, np.stack(batch))


def export_tfjs_via_onnx(model: Any, out: Path, imgsz: int, web_quant: str,
                         sample_pool: Sequence[str]) -> Path:
    """TF.js export that avoids ultralytics' LiteRT step (Linux x86 / macOS only since 8.4):
    ONNX -> onnx2tf SavedModel (NHWC input, raw [1, 4 + nc, N] head) -> tensorflowjs_converter.
    Returns the TF.js model directory."""
    import subprocess

    scripts = Path(sys.executable).parent
    work = out / "tfjs_build"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    onnx_path = Path(model.export(format="onnx", imgsz=imgsz, nms=False, simplify=True,
                                  opset=17))
    write_onnx2tf_sample(work, sample_pool)
    # check=False: onnx2tf may exit non-zero when an optional external tool is missing after
    # the SavedModel is already written; the existence check below is the real gate.
    # -dgc: TF.js has no grouped conv2d (YOLO11's depthwise/attention convs), so split them.
    subprocess.run([str(scripts / "onnx2tf"), "-i", str(onnx_path.resolve()),
                    "-o", "saved_model", "-osd", "-dgc"], cwd=work, check=False)
    if not (work / "saved_model" / "saved_model.pb").exists():
        raise RuntimeError("onnx2tf did not produce a SavedModel; see its output above")
    cmd = [str(scripts / "tensorflowjs_converter"), "--input_format=tf_saved_model",
           "--output_format=tfjs_graph_model", "--signature_name=serving_default",
           "--saved_model_tags=serve"]
    if web_quant == "float16":
        cmd.append("--quantize_float16=*")
    elif web_quant == "uint8":
        cmd.append("--quantize_uint8=*")
    subprocess.run(cmd + ["saved_model", "web_model"], cwd=work, check=False)
    if not (work / "web_model" / "model.json").exists():
        raise RuntimeError("tensorflowjs_converter did not produce model.json")
    return work / "web_model"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--weights", required=True, type=Path)
    ap.add_argument("--data", required=True, type=Path, help="data.yaml used for training")
    ap.add_argument("--out", type=Path, default=Path("exports/latest"))
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--calib-n", type=int, default=500, help="calibration images (>= 300)")
    ap.add_argument("--formats", nargs="+", default=["tflite", "tfjs"],
                    choices=["tflite", "tfjs"])
    ap.add_argument("--web-quant", choices=["none", "float16", "uint8"], default="float16",
                    help="TF.js weight quantisation (float16 halves the download)")
    ap.add_argument("--web-out", type=Path, help="also copy the web model here")
    ap.add_argument("--tfjs-route", choices=["auto", "ultralytics", "onnx"], default="auto",
                    help="onnx = ONNX -> onnx2tf -> tensorflowjs_converter; auto picks it off "
                         "Linux/macOS, where ultralytics' TF.js export refuses to run")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args(argv)

    from ultralytics import YOLO

    spec = load_classes()
    args.out.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {"weights": str(args.weights), "imgsz": args.imgsz}
    model = YOLO(str(args.weights))
    model_names = [str(n) for _, n in sorted(dict(getattr(model, "names", {}) or {}).items())]
    if model_names and model_names != spec.names:
        print("[export] WARNING: model class names differ from classes.yaml; exporting the "
              "model's own names")
    names = model_names or spec.names

    if "tflite" in args.formats:
        pool = calibration_pool(args.data)
        calib = select_calibration_images(pool, args.calib_n, args.seed)
        if len(calib) < 300:
            print(f"[export] WARNING: only {len(calib)} calibration images (< 300)")
        calib_yaml = write_calibration_yaml(args.out, calib, names)
        path = Path(model.export(format="tflite", int8=True, data=str(calib_yaml),
                                 imgsz=args.imgsz, nms=False))
        tfl = pick_tflite(path)
        shutil.copy2(tfl, args.out / "drishti_yolo_int8.tflite")
        (args.out / "labels.txt").write_text("\n".join(names) + "\n", encoding="utf-8")
        report["tflite"] = {"source": str(tfl), "calibration_images": len(calib)}
        print(f"[export] LiteRT int8 -> {args.out / 'drishti_yolo_int8.tflite'}")

    if "tfjs" in args.formats:
        if args.tfjs_route == "auto":
            args.tfjs_route = "ultralytics" if sys.platform in ("linux", "darwin") else "onnx"
        if args.tfjs_route == "onnx":
            src = export_tfjs_via_onnx(model, args.out, args.imgsz, args.web_quant,
                                       [p for p, _ in calibration_pool(args.data)])
        else:
            kw: dict[str, Any] = {"format": "tfjs", "imgsz": args.imgsz, "nms": False}
            if args.web_quant == "float16":
                kw["half"] = True
            elif args.web_quant == "uint8":
                kw.update(int8=True, data=str(args.data))
            src = Path(model.export(**kw))
        web_dir = args.out / "web_model"
        if web_dir.exists():
            shutil.rmtree(web_dir)
        shutil.copytree(src, web_dir)
        write_web_metadata(web_dir, names, args.imgsz, args.weights.stem)
        report["tfjs"] = {"source": str(src), "quant": args.web_quant, "route": args.tfjs_route}
        print(f"[export] TF.js -> {web_dir / 'model.json'}")
        if args.web_out:
            if args.web_out.exists():
                shutil.rmtree(args.web_out)
            shutil.copytree(web_dir, args.web_out)
            print(f"[export] copied web model to {args.web_out}")

    (args.out / "export_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
