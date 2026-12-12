#!/usr/bin/env python3
"""Fine-tune YOLO11n (or YOLOv8n with --arch yolov8n) on the merged Drishti dataset.

    python train.py --data datasets/drishti_v1/data.yaml
    python train.py --data ... --arch yolov8n          # explicit fallback
    python train.py --data ... --arch auto             # YOLO11n, fall back to YOLOv8n on error

Starts from COCO-pretrained weights (transfer learning: COCO already knows person, car, bus,
chair …). On top of ultralytics' built-in augmentation, it adds street-camera degradations a
blind user's phone actually sees, via Albumentations:
  motion blur (walking + moving vehicles), low light (gamma darkening, sensor/ISO noise),
  rain streaks and haze (monsoon), JPEG artefacts (cheap phone camera / video frames).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

ARCH_WEIGHTS = {"yolo11n": "yolo11n.pt", "yolov8n": "yolov8n.pt"}

# Hyper-parameters tuned for small-object street scenes at 640 px. All are ultralytics train
# arguments; override any of them with --set key=value.
DEFAULT_HPARAMS: dict[str, Any] = {
    "imgsz": 640,
    "epochs": 150,
    "patience": 30,
    "batch": 32,
    "optimizer": "auto",
    "cos_lr": True,
    "close_mosaic": 15,
    # Colour/brightness: hsv_v widened for dusk, night and harsh noon sun.
    "hsv_h": 0.015,
    "hsv_s": 0.6,
    "hsv_v": 0.55,
    # Geometry: a chest-mounted phone tilts and sways while walking.
    "degrees": 5.0,
    "translate": 0.1,
    "scale": 0.5,
    "shear": 2.0,
    "perspective": 0.0005,
    # Left-right flips are safe: no class is handedness-specific.
    "fliplr": 0.5,
    "flipud": 0.0,
    "mosaic": 1.0,
    "mixup": 0.1,
    "copy_paste": 0.0,
}


def street_albumentations(p_scale: float = 1.0) -> list:
    """Albumentations pipeline for motion blur, low light and rain. Pixel-level only, so
    boxes are unaffected. Imported lazily: albumentations is only needed when training."""
    import albumentations as A  # noqa: N812

    def p(x: float) -> float:
        return min(1.0, x * p_scale)

    return [
        A.MotionBlur(blur_limit=(3, 15), p=p(0.25)),
        A.OneOf([
            # gamma > 100 darkens in albumentations: simulates dusk / dim indoor light.
            A.RandomGamma(gamma_limit=(130, 260)),
            A.RandomBrightnessContrast(brightness_limit=(-0.45, 0.05), contrast_limit=(-0.3, 0.1)),
        ], p=p(0.3)),
        A.OneOf([A.ISONoise(color_shift=(0.01, 0.05), intensity=(0.1, 0.6)), A.GaussNoise()],
                p=p(0.2)),
        A.RandomRain(blur_value=3, brightness_coefficient=0.8, drop_length=15, p=p(0.12)),
        A.RandomFog(p=p(0.05)),
        A.ImageCompression(quality_range=(35, 90), p=p(0.25)),
        A.CLAHE(p=p(0.02)),
        A.ToGray(p=p(0.01)),
    ]


def install_street_augmentations(p_scale: float = 1.0) -> bool:
    """Replace ultralytics' default Albumentations transform with ``street_albumentations``.

    Ultralytics builds ``ultralytics.data.augment.Albumentations`` inside every training
    dataset. We wrap its __init__ so the instance uses our pipeline. Returns False (and
    leaves ultralytics untouched) if the internals moved in a newer release.
    """
    try:
        import albumentations as A  # noqa: N812
        from ultralytics.data import augment
    except ImportError as exc:
        print(f"[train] custom augmentation disabled: {exc}")
        return False
    cls = getattr(augment, "Albumentations", None)
    if cls is None:
        print("[train] ultralytics has no Albumentations class; custom augmentation disabled")
        return False
    original_init = cls.__init__

    def patched_init(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        original_init(self, *args, **kwargs)
        # Pixel-only transforms: no bbox_params. Ultralytics calls a non-spatial transform
        # with the image alone, and albumentations 2.x rejects bbox_params without bboxes.
        self.transform = A.Compose(street_albumentations(p_scale))
        if hasattr(self, "contains_spatial"):
            self.contains_spatial = False  # pixel-only: no bbox remapping needed

    cls.__init__ = patched_init
    return True


def parse_overrides(pairs: list[str]) -> dict[str, Any]:
    """['epochs=10', 'cos_lr=false', 'lr0=0.005', 'device=0,1'] -> typed dict."""
    out: dict[str, Any] = {}
    for pair in pairs:
        if "=" not in pair:
            raise ValueError(f"--set expects key=value, got {pair!r}")
        k, v = pair.split("=", 1)
        low = v.lower()
        if low in ("true", "false"):
            out[k] = low == "true"
        else:
            try:
                out[k] = int(v)
            except ValueError:
                try:
                    out[k] = float(v)
                except ValueError:
                    out[k] = v
    return out


def build_train_args(data: str, project: str, name: str, device: str | None,
                     overrides: dict[str, Any]) -> dict[str, Any]:
    args = {**DEFAULT_HPARAMS, "data": data, "project": project, "name": name, **overrides}
    if device is not None:
        args["device"] = device
    return args


def candidate_archs(arch: str) -> list[str]:
    if arch == "auto":
        return ["yolo11n", "yolov8n"]
    if arch not in ARCH_WEIGHTS:
        raise ValueError(f"unknown arch {arch!r}; choose from {sorted(ARCH_WEIGHTS)} or auto")
    return [arch]


def train(arch: str, train_args: dict[str, Any], yolo_cls: Any = None) -> tuple[str, Any]:
    """Train with the first architecture that loads. ``yolo_cls`` is injectable for tests."""
    if yolo_cls is None:
        from ultralytics import YOLO as yolo_cls  # noqa: N813
    errors = []
    for a in candidate_archs(arch):
        try:
            model = yolo_cls(ARCH_WEIGHTS[a])
        except Exception as exc:  # noqa: BLE001 - old ultralytics raises various errors
            errors.append(f"{a}: {exc}")
            print(f"[train] could not load {a} ({exc}); trying next architecture")
            continue
        print(f"[train] training {a} with {train_args}")
        results = model.train(**{**train_args, "name": f"{train_args['name']}_{a}"})
        return a, results
    raise RuntimeError("no architecture could be loaded: " + "; ".join(errors))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--data", required=True, help="data.yaml from merge_datasets.py")
    ap.add_argument("--arch", default="yolo11n", choices=["yolo11n", "yolov8n", "auto"])
    ap.add_argument("--project", default="runs/drishti")
    ap.add_argument("--name", default="india")
    ap.add_argument("--device", help="e.g. 0, 0,1, cpu, mps")
    ap.add_argument("--no-custom-aug", action="store_true",
                    help="use ultralytics' default Albumentations only")
    ap.add_argument("--aug-strength", type=float, default=1.0,
                    help="scales the probability of every custom augmentation")
    ap.add_argument("--set", nargs="*", default=[], metavar="KEY=VALUE",
                    help="override any ultralytics train argument")
    args = ap.parse_args(argv)

    if not args.no_custom_aug:
        install_street_augmentations(args.aug_strength)
    # ultralytics nests a relative project under runs/detect/, so pin it
    project = str(Path(args.project).resolve())
    train_args = build_train_args(args.data, project, args.name, args.device,
                                  parse_overrides(args.set))
    arch, _ = train(args.arch, train_args)
    print(f"[train] done ({arch}). Best weights: "
          f"{project}/{args.name}_{arch}/weights/best.pt")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
