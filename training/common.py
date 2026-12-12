"""Shared helpers for the Drishti-Vani detector pipeline.

Everything here is pure Python (plus PyYAML) so it imports and unit-tests without torch,
ultralytics or a GPU.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Iterator, Sequence

import yaml

TRAINING_DIR = Path(__file__).resolve().parent
CLASSES_YAML = TRAINING_DIR / "classes.yaml"
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".bmp", ".webp")

# One YOLO label row: (class_id, cx, cy, w, h), coordinates normalised to [0, 1].
YoloBox = tuple[int, float, float, float, float]


@dataclass(frozen=True)
class ClassSpec:
    names: list[str]
    groups: dict[str, list[str]] = field(default_factory=dict)
    acceptance: dict = field(default_factory=dict)

    @property
    def name_to_id(self) -> dict[str, int]:
        return {n: i for i, n in enumerate(self.names)}

    @property
    def nc(self) -> int:
        return len(self.names)

    def id_of(self, name: str) -> int:
        try:
            return self.name_to_id[name]
        except KeyError as exc:
            raise KeyError(f"unknown Drishti class {name!r}") from exc

    def group_of(self, name: str) -> str | None:
        for group, members in self.groups.items():
            if name in members:
                return group
        return None


def load_classes(path: str | os.PathLike = CLASSES_YAML) -> ClassSpec:
    """Load classes.yaml and validate that IDs are contiguous from 0 and names unique."""
    with open(path, encoding="utf-8") as f:
        raw = yaml.safe_load(f)
    names_map = raw["names"]
    ids = sorted(int(k) for k in names_map)
    if ids != list(range(len(ids))):
        raise ValueError(f"class IDs must be contiguous from 0, got {ids}")
    names = [str(names_map[i]) for i in ids]
    if len(set(names)) != len(names):
        raise ValueError("class names must be unique")
    groups = {g: list(m) for g, m in (raw.get("groups") or {}).items()}
    for g, members in groups.items():
        unknown = set(members) - set(names)
        if unknown:
            raise ValueError(f"group {g!r} references unknown classes {sorted(unknown)}")
    return ClassSpec(names=names, groups=groups, acceptance=dict(raw.get("acceptance") or {}))


def voc_to_yolo(
    xmin: float, ymin: float, xmax: float, ymax: float, img_w: float, img_h: float,
    min_size_px: float = 2.0,
) -> tuple[float, float, float, float] | None:
    """Pixel corner box -> normalised (cx, cy, w, h), clipped to the image.

    Returns None for degenerate boxes (smaller than ``min_size_px`` after clipping), which
    IDD has a few of.
    """
    if img_w <= 0 or img_h <= 0:
        raise ValueError("image size must be positive")
    x1, x2 = sorted((xmin, xmax))
    y1, y2 = sorted((ymin, ymax))
    x1, x2 = max(0.0, x1), min(float(img_w), x2)
    y1, y2 = max(0.0, y1), min(float(img_h), y2)
    w, h = x2 - x1, y2 - y1
    if w < min_size_px or h < min_size_px:
        return None
    return ((x1 + w / 2) / img_w, (y1 + h / 2) / img_h, w / img_w, h / img_h)


def coco_to_yolo(
    bbox: Sequence[float], img_w: float, img_h: float, min_size_px: float = 2.0
) -> tuple[float, float, float, float] | None:
    """COCO [x, y, w, h] pixels -> normalised (cx, cy, w, h)."""
    x, y, w, h = bbox
    return voc_to_yolo(x, y, x + w, y + h, img_w, img_h, min_size_px)


def format_yolo_line(box: YoloBox) -> str:
    cls, cx, cy, w, h = box
    return f"{cls} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}"


def write_yolo_labels(path: str | os.PathLike, boxes: Iterable[YoloBox]) -> None:
    """Write a label file. An empty file is valid: it marks a pure-background image."""
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    lines = [format_yolo_line(b) for b in boxes]
    Path(path).write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")


def read_yolo_labels(path: str | os.PathLike) -> list[YoloBox]:
    p = Path(path)
    if not p.exists():
        return []
    out: list[YoloBox] = []
    for line in p.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if not parts:
            continue
        if len(parts) != 5:
            raise ValueError(f"{p}: expected 5 columns, got {line!r}")
        out.append((int(parts[0]), *(float(v) for v in parts[1:])))  # type: ignore[arg-type]
    return out


def iter_images(root: str | os.PathLike) -> Iterator[Path]:
    for p in sorted(Path(root).rglob("*")):
        if p.suffix.lower() in IMAGE_EXTS and p.is_file():
            yield p


def label_path_for(image_path: Path, images_root: Path, labels_root: Path) -> Path:
    """images/<split>/a/b.jpg -> labels/<split>/a/b.txt (the ultralytics convention)."""
    return (labels_root / image_path.relative_to(images_root)).with_suffix(".txt")


def place_file(src: Path, dst: Path, mode: str = "copy") -> None:
    """Copy, hard-link or symlink ``src`` to ``dst``. Hard links fall back to copying
    across filesystems; symlinks need admin rights or developer mode on Windows."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() or dst.is_symlink():
        dst.unlink()
    if mode == "copy":
        shutil.copy2(src, dst)
    elif mode == "hardlink":
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)
    elif mode == "symlink":
        dst.symlink_to(Path(src).resolve())
    else:
        raise ValueError(f"unknown file mode {mode!r}")


def write_data_yaml(
    path: str | os.PathLike, root: str | os.PathLike, names: Sequence[str], **splits: str
) -> None:
    """Write an ultralytics data.yaml. ``splits`` maps split name -> path relative to root."""
    data = {"path": str(Path(root).resolve()), **splits, "nc": len(names),
            "names": {i: n for i, n in enumerate(names)}}
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        yaml.safe_dump(data, f, sort_keys=False, allow_unicode=True)
