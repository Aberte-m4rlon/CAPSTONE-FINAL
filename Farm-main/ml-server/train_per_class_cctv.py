"""Extract frames from new CCTV videos in Downloads and train separate per-class models:
1. sheep_model  (ml-server/models/per_class/sheep/best.pt)
2. goat_model   (ml-server/models/per_class/goat/best.pt)
3. empty_kulungan_model (ml-server/models/per_class/empty_kulungan/best.pt)
4. combined_goat_sheep  (ml-server/models/per_class/combined_goat_sheep/best.pt)
"""

from __future__ import annotations

import glob
import hashlib
import json
import os
import random
import shutil
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

ROOT = Path(__file__).resolve().parent
DOWNLOADS_DIR = Path(r"C:\Users\admin\Downloads")
BASE_DATASET = ROOT / "datasets" / "sheep_goat_combined_20261102"
CCTV_OUT = ROOT / "datasets" / "cctv_downloads_20261119"
PER_CLASS_DATASETS = ROOT / "datasets" / "per_class_20261119"
PER_CLASS_MODELS = ROOT / "models" / "per_class"
ACTIVE_MODEL = ROOT / "models" / "active" / "best.pt"
YOLO_BASE = ROOT / "yolo11n.pt"

SHEEP_VIDEOS = [
    "17950668127871795063637346_0.mp4",
    "17950668132621795055127276_0.mp4",
    "17950668154531795064312016_0.mp4",
]
EMPTY_VIDEOS = [
    "17950668142581795056747246_0.mp4",
    "17950668149371794059620368_0.mp4",
]

random.seed(42)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def extract_cctv_frames() -> dict[str, list[Path]]:
    """Extract sheep-labeled frames and empty-kulungan negative frames from Downloads CCTV videos."""
    if CCTV_OUT.exists():
        shutil.rmtree(CCTV_OUT)
    sheep_img_dir = CCTV_OUT / "sheep_frames" / "images"
    sheep_lbl_dir = CCTV_OUT / "sheep_frames" / "labels"
    empty_img_dir = CCTV_OUT / "empty_frames" / "images"
    empty_lbl_dir = CCTV_OUT / "empty_frames" / "labels"
    for d in (sheep_img_dir, sheep_lbl_dir, empty_img_dir, empty_lbl_dir):
        d.mkdir(parents=True, exist_ok=True)

    teacher = YOLO(str(ACTIVE_MODEL))
    sheep_paths: list[Path] = []
    empty_paths: list[Path] = []

    # 1. Extract and pseudo-label sheep frames
    for vid_name in SHEEP_VIDEOS:
        vid_path = DOWNLOADS_DIR / vid_name
        if not vid_path.exists():
            print(f"[WARN] Missing video: {vid_path}")
            continue
        cap = cv2.VideoCapture(str(vid_path))
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        step = max(1, total // 25)
        saved = 0
        for idx in range(0, total, step):
            if saved >= 22:
                break
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok:
                continue
            res = teacher.predict(frame, conf=0.38, iou=0.45, imgsz=640, verbose=False)[0]
            if res.boxes is None or len(res.boxes) == 0:
                continue
            h, w = frame.shape[:2]
            lines: list[str] = []
            for box in res.boxes:
                x1, y1, x2, y2 = box.xyxy[0].tolist()
                bw = (x2 - x1) / w
                bh = (y2 - y1) / h
                cx = ((x1 + x2) / 2) / w
                cy = ((y1 + y2) / 2) / h
                # Exclude top timestamp bar and implausible tiny/giant boxes
                if cy < 0.13 or bw < 0.05 or bh < 0.05 or (bw * bh) > 0.72:
                    continue
                # Force class 1 (sheep) in the sheep kulungan videos
                lines.append(f"1 {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
            if not lines:
                continue
            stem = f"{vid_path.stem}_f{idx:06d}"
            img_out = sheep_img_dir / f"{stem}.jpg"
            lbl_out = sheep_lbl_dir / f"{stem}.txt"
            cv2.imwrite(str(img_out), frame)
            lbl_out.write_text("\n".join(lines) + "\n", encoding="utf-8")
            sheep_paths.append(img_out)
            saved += 1
        cap.release()
        print(f"[CCTV] {vid_name}: extracted {saved} sheep frames")

    # 2. Extract empty kulungan frames (day + night) with empty labels
    for vid_name in EMPTY_VIDEOS:
        vid_path = DOWNLOADS_DIR / vid_name
        if not vid_path.exists():
            print(f"[WARN] Missing video: {vid_path}")
            continue
        cap = cv2.VideoCapture(str(vid_path))
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        step = max(1, total // 24)
        saved = 0
        for idx in range(0, total, step):
            if saved >= 20:
                break
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok:
                continue
            stem = f"{vid_path.stem}_f{idx:06d}"
            img_out = empty_img_dir / f"{stem}.jpg"
            lbl_out = empty_lbl_dir / f"{stem}.txt"
            cv2.imwrite(str(img_out), frame)
            lbl_out.write_text("", encoding="utf-8")
            empty_paths.append(img_out)
            saved += 1
        cap.release()
        print(f"[CCTV] {vid_name}: extracted {saved} empty_kulungan frames")

    return {"sheep": sheep_paths, "empty": empty_paths}


def collect_base_pairs(split: str) -> list[tuple[Path, Path]]:
    img_dir = BASE_DATASET / "images" / split
    lbl_dir = BASE_DATASET / "labels" / split
    pairs: list[tuple[Path, Path]] = []
    for img_path in sorted(img_dir.glob("*")):
        lbl_path = lbl_dir / f"{img_path.stem}.txt"
        if lbl_path.exists():
            pairs.append((img_path, lbl_path))
    return pairs


def filter_label_lines(lbl_path: Path, keep_cls: int, remap_to: int = 0) -> list[str]:
    out: list[str] = []
    for line in lbl_path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) == 5 and int(float(parts[0])) == keep_cls:
            out.append(f"{remap_to} {' '.join(parts[1:])}")
    return out


def prepare_single_class_yolo(
    name: str,
    target_cls: int,
    cctv_sheep: list[Path],
    cctv_empty: list[Path],
    max_train: int = 240,
    max_val: int = 60,
) -> Path:
    ds_dir = PER_CLASS_DATASETS / name
    if ds_dir.exists():
        shutil.rmtree(ds_dir)
    for split in ("train", "val"):
        (ds_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (ds_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    train_pos: list[tuple[Path, list[str]]] = []
    val_pos: list[tuple[Path, list[str]]] = []

    for img_p, lbl_p in collect_base_pairs("train"):
        lines = filter_label_lines(lbl_p, target_cls, remap_to=0)
        if lines:
            train_pos.append((img_p, lines))
    for img_p, lbl_p in collect_base_pairs("val"):
        lines = filter_label_lines(lbl_p, target_cls, remap_to=0)
        if lines:
            val_pos.append((img_p, lines))

    if target_cls == 1:
        # Include new CCTV sheep frames
        random.shuffle(cctv_sheep)
        split_idx = max(1, int(len(cctv_sheep) * 0.8))
        for img_p in cctv_sheep[:split_idx]:
            lbl_p = img_p.parents[1] / "labels" / f"{img_p.stem}.txt"
            lines = filter_label_lines(lbl_p, 1, remap_to=0)
            if lines:
                train_pos.append((img_p, lines))
        for img_p in cctv_sheep[split_idx:]:
            lbl_p = img_p.parents[1] / "labels" / f"{img_p.stem}.txt"
            lines = filter_label_lines(lbl_p, 1, remap_to=0)
            if lines:
                val_pos.append((img_p, lines))

    random.shuffle(train_pos)
    random.shuffle(val_pos)
    train_pos = train_pos[:max_train]
    val_pos = val_pos[:max_val]

    # Add empty kulungan frames as hard negatives
    random.shuffle(cctv_empty)
    e_split = max(1, int(len(cctv_empty) * 0.8))
    train_neg = [(p, []) for p in cctv_empty[:e_split]]
    val_neg = [(p, []) for p in cctv_empty[e_split:]]

    for split, items in (("train", train_pos + train_neg), ("val", val_pos + val_neg)):
        for i, (img_p, lines) in enumerate(items):
            dst_img = ds_dir / "images" / split / f"{name}_{i:04d}{img_p.suffix.lower()}"
            dst_lbl = ds_dir / "labels" / split / f"{name}_{i:04d}.txt"
            shutil.copy2(img_p, dst_img)
            dst_lbl.write_text(("\n".join(lines) + "\n") if lines else "", encoding="utf-8")

    yaml_path = ds_dir / "data.yaml"
    yaml_path.write_text(
        f"path: {ds_dir.as_posix()}\ntrain: images/train\nval: images/val\nnc: 1\nnames:\n  0: {name}\n",
        encoding="utf-8",
    )
    print(f"[DATASET:{name}] train={len(train_pos)} pos + {len(train_neg)} empty | val={len(val_pos)} pos + {len(val_neg)} empty")
    return yaml_path


def prepare_empty_kulungan_cls(cctv_sheep: list[Path], cctv_empty: list[Path]) -> Path:
    """Prepare classification dataset: empty_kulungan vs occupied."""
    ds_dir = PER_CLASS_DATASETS / "empty_kulungan_cls"
    if ds_dir.exists():
        shutil.rmtree(ds_dir)

    occupied_imgs = list(cctv_sheep)
    for img_p, _ in collect_base_pairs("train")[:60]:
        occupied_imgs.append(img_p)

    random.shuffle(cctv_empty)
    random.shuffle(occupied_imgs)
    occupied_imgs = occupied_imgs[: max(len(cctv_empty) * 2, 60)]

    for cls_name, imgs in (("empty_kulungan", cctv_empty), ("occupied", occupied_imgs)):
        split_idx = max(1, int(len(imgs) * 0.8))
        for split, subset in (("train", imgs[:split_idx]), ("val", imgs[split_idx:])):
            out_dir = ds_dir / split / cls_name
            out_dir.mkdir(parents=True, exist_ok=True)
            for i, img_p in enumerate(subset):
                shutil.copy2(img_p, out_dir / f"{cls_name}_{i:04d}{img_p.suffix.lower()}")

    print(f"[DATASET:empty_kulungan_cls] empty={len(cctv_empty)}, occupied={len(occupied_imgs)}")
    return ds_dir


def prepare_combined_dataset(cctv_sheep: list[Path], cctv_empty: list[Path]) -> Path:
    """Prepare combined goat+sheep+empty_negatives dataset."""
    ds_dir = PER_CLASS_DATASETS / "combined_goat_sheep"
    if ds_dir.exists():
        shutil.rmtree(ds_dir)
    for split in ("train", "val"):
        (ds_dir / "images" / split).mkdir(parents=True, exist_ok=True)
        (ds_dir / "labels" / split).mkdir(parents=True, exist_ok=True)

    train_pairs = collect_base_pairs("train")
    val_pairs = collect_base_pairs("val")
    random.shuffle(train_pairs)
    random.shuffle(val_pairs)
    train_pairs = train_pairs[:240]
    val_pairs = val_pairs[:70]

    random.shuffle(cctv_sheep)
    s_split = max(1, int(len(cctv_sheep) * 0.8))
    for p in cctv_sheep[:s_split]:
        train_pairs.append((p, p.parents[1] / "labels" / f"{p.stem}.txt"))
    for p in cctv_sheep[s_split:]:
        val_pairs.append((p, p.parents[1] / "labels" / f"{p.stem}.txt"))

    random.shuffle(cctv_empty)
    e_split = max(1, int(len(cctv_empty) * 0.8))
    for p in cctv_empty[:e_split]:
        train_pairs.append((p, p.parents[1] / "labels" / f"{p.stem}.txt"))
    for p in cctv_empty[e_split:]:
        val_pairs.append((p, p.parents[1] / "labels" / f"{p.stem}.txt"))

    for split, pairs in (("train", train_pairs), ("val", val_pairs)):
        for i, (img_p, lbl_p) in enumerate(pairs):
            shutil.copy2(img_p, ds_dir / "images" / split / f"comb_{i:04d}{img_p.suffix.lower()}")
            shutil.copy2(lbl_p, ds_dir / "labels" / split / f"comb_{i:04d}.txt")

    yaml_path = ds_dir / "data.yaml"
    yaml_path.write_text(
        f"path: {ds_dir.as_posix()}\ntrain: images/train\nval: images/val\nnc: 2\nnames:\n  0: goat\n  1: sheep\n",
        encoding="utf-8",
    )
    print(f"[DATASET:combined_goat_sheep] train={len(train_pairs)}, val={len(val_pairs)}")
    return yaml_path


def main() -> None:
    PER_CLASS_MODELS.mkdir(parents=True, exist_ok=True)
    extracted = extract_cctv_frames()
    cctv_sheep = extracted["sheep"]
    cctv_empty = extracted["empty"]

    sheep_yaml = prepare_single_class_yolo("sheep", 1, cctv_sheep, cctv_empty)
    goat_yaml = prepare_single_class_yolo("goat", 0, cctv_sheep, cctv_empty)
    empty_cls_dir = prepare_empty_kulungan_cls(cctv_sheep, cctv_empty)
    combined_yaml = prepare_combined_dataset(cctv_sheep, cctv_empty)

    summary: dict[str, dict[str, str]] = {}

    # 1. Train dedicated SHEEP model
    print("\n=== Training dedicated SHEEP model ===")
    sheep_model = YOLO(str(YOLO_BASE))
    sheep_model.train(
        data=str(sheep_yaml),
        epochs=10,
        imgsz=416,
        batch=16,
        device="cpu",
        workers=0,
        project=str(PER_CLASS_MODELS),
        name="sheep",
        exist_ok=True,
        verbose=False,
    )
    sheep_pt = PER_CLASS_MODELS / "sheep" / "weights" / "best.pt"
    sheep_final = PER_CLASS_MODELS / "sheep_model.pt"
    shutil.copy2(sheep_pt, sheep_final)
    summary["sheep"] = {"path": str(sheep_final), "sha256": sha256_file(sheep_final)}

    # 2. Train dedicated GOAT model
    print("\n=== Training dedicated GOAT model ===")
    goat_model = YOLO(str(YOLO_BASE))
    goat_model.train(
        data=str(goat_yaml),
        epochs=10,
        imgsz=416,
        batch=16,
        device="cpu",
        workers=0,
        project=str(PER_CLASS_MODELS),
        name="goat",
        exist_ok=True,
        verbose=False,
    )
    goat_pt = PER_CLASS_MODELS / "goat" / "weights" / "best.pt"
    goat_final = PER_CLASS_MODELS / "goat_model.pt"
    shutil.copy2(goat_pt, goat_final)
    summary["goat"] = {"path": str(goat_final), "sha256": sha256_file(goat_final)}

    # 3. Train dedicated EMPTY KULUNGAN model
    print("\n=== Training dedicated EMPTY KULUNGAN model ===")
    empty_model = YOLO("yolo11n-cls.pt")
    empty_model.train(
        data=str(empty_cls_dir),
        epochs=10,
        imgsz=224,
        batch=16,
        device="cpu",
        workers=0,
        project=str(PER_CLASS_MODELS),
        name="empty_kulungan",
        exist_ok=True,
        verbose=False,
    )
    empty_pt = PER_CLASS_MODELS / "empty_kulungan" / "weights" / "best.pt"
    empty_final = PER_CLASS_MODELS / "empty_kulungan_model.pt"
    shutil.copy2(empty_pt, empty_final)
    summary["empty_kulungan"] = {"path": str(empty_final), "sha256": sha256_file(empty_final)}

    # 4. Train combined GOAT+SHEEP+EMPTY-NEGATIVES model
    print("\n=== Training combined GOAT + SHEEP model (with empty kulungan negatives) ===")
    comb_model = YOLO(str(ACTIVE_MODEL))
    comb_model.train(
        data=str(combined_yaml),
        epochs=10,
        imgsz=416,
        batch=16,
        device="cpu",
        workers=0,
        project=str(PER_CLASS_MODELS),
        name="combined_goat_sheep",
        exist_ok=True,
        verbose=False,
    )
    comb_pt = PER_CLASS_MODELS / "combined_goat_sheep" / "weights" / "best.pt"
    comb_final = PER_CLASS_MODELS / "combined_goat_sheep_model.pt"
    shutil.copy2(comb_pt, comb_final)
    summary["combined_goat_sheep"] = {"path": str(comb_final), "sha256": sha256_file(comb_final)}

    manifest_path = PER_CLASS_MODELS / "manifest.json"
    manifest_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("\n=== TRAINING COMPLETE ===")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
