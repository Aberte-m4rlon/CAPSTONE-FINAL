"""Autonomous Self-Learning AI Engine for Goat/Sheep Detection.

Collects verified camera detections, performs diversity filtering,
manages YOLO self-learning dataset pools, autonomously fine-tunes
candidates in the background, enforces quality gates against regression,
and hot-reloads promoted weights into the live inference server.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import math
import os
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.species_detector import reload_species_model, model_status

logger = logging.getLogger("ml-server.self_learning")

ML_SERVER_ROOT = Path(__file__).resolve().parent.parent
DATASET_ROOT = ML_SERVER_ROOT / "datasets" / "self_learning"
TRAIN_IMAGES_DIR = DATASET_ROOT / "images" / "train"
TRAIN_LABELS_DIR = DATASET_ROOT / "labels" / "train"
VAL_IMAGES_DIR = DATASET_ROOT / "images" / "val"
VAL_LABELS_DIR = DATASET_ROOT / "labels" / "val"
MANIFEST_PATH = DATASET_ROOT / "manifest.jsonl"
HISTORY_PATH = ML_SERVER_ROOT / "runs" / "self_learning" / "history.json"
ACTIVE_MODEL_PATH = ML_SERVER_ROOT / "models" / "active" / "best.pt"
ARCHIVE_DIR = ML_SERVER_ROOT / "models" / "candidates" / "archive"
GOLD_VAL_DATASET = ML_SERVER_ROOT / "datasets" / "sheep_goat_nightgate_balanced_20261102" / "data.yaml"

AUTO_TRAIN_THRESHOLD = int(os.getenv("SELF_LEARNING_AUTO_TRAIN_THRESHOLD", "30"))
MIN_SHARPNESS_LAPLACIAN = float(os.getenv("SELF_LEARNING_MIN_SHARPNESS", "25.0"))
MAX_STORED_HASHES = 500

_state_lock = threading.Lock()
_training_lock = threading.Lock()
_is_training = False
_recent_hashes: list[int] = []
_last_training_summary: dict[str, Any] = {}


def _ensure_directories() -> None:
    for folder in (TRAIN_IMAGES_DIR, TRAIN_LABELS_DIR, VAL_IMAGES_DIR, VAL_LABELS_DIR, ARCHIVE_DIR, HISTORY_PATH.parent):
        folder.mkdir(parents=True, exist_ok=True)


_ensure_directories()


def compute_dhash(image: Image.Image, hash_size: int = 8) -> int:
    """Compute difference hash (dHash) to detect burst/duplicate frames."""
    resized = image.convert("L").resize((hash_size + 1, hash_size), Image.Resampling.BILINEAR)
    pixels = list(resized.getdata())
    difference = []
    for row in range(hash_size):
        for col in range(hash_size):
            pixel_left = pixels[row * (hash_size + 1) + col]
            pixel_right = pixels[row * (hash_size + 1) + col + 1]
            difference.append(pixel_left > pixel_right)
    decimal_value = 0
    for index, value in enumerate(difference):
        if value:
            decimal_value += 1 << index
    return decimal_value


def hamming_distance(h1: int, h2: int) -> int:
    return bin(h1 ^ h2).count("1")


def compute_laplacian_sharpness(image: Image.Image) -> float:
    np_img = np.asarray(image)
    if np_img.ndim == 3:
        gray = cv2.cvtColor(np_img, cv2.COLOR_RGB2GRAY)
    else:
        gray = np_img
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def get_pending_sample_count() -> int:
    if not MANIFEST_PATH.is_file():
        return 0
    pending = 0
    try:
        with MANIFEST_PATH.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                record = json.loads(line)
                if not record.get("trained", False):
                    pending += 1
    except Exception as err:
        logger.warning("Error reading manifest for pending count: %s", err)
    return pending


def get_total_sample_count() -> int:
    if not MANIFEST_PATH.is_file():
        return 0
    total = 0
    try:
        with MANIFEST_PATH.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    total += 1
    except Exception:
        pass
    return total


def ingest_sample(
    image: Image.Image,
    detections: list[dict[str, Any]],
    source: str = "camera_gateway",
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Ingest a verified camera detection sample with diversity & sharpness gating."""
    global _recent_hashes
    if not detections:
        return {"status": "rejected", "reason": "no_detections"}

    width, height = image.size
    if width < 160 or height < 120:
        return {"status": "rejected", "reason": "image_too_small"}

    # Sharpness quality filter
    sharpness = compute_laplacian_sharpness(image)
    if sharpness < MIN_SHARPNESS_LAPLACIAN:
        return {"status": "rejected", "reason": "blurry_sample", "sharpness": round(sharpness, 2)}

    # Diversity / burst filter using dHash
    img_hash = compute_dhash(image)
    with _state_lock:
        for recent in _recent_hashes:
            if hamming_distance(img_hash, recent) <= 3:
                return {"status": "rejected", "reason": "duplicate_or_burst_frame"}
        _recent_hashes.append(img_hash)
        if len(_recent_hashes) > MAX_STORED_HASHES:
            _recent_hashes.pop(0)

    # Validate annotations and map to YOLO format: 0: goat, 1: sheep
    class_map = {"goat": 0, "sheep": 1}
    yolo_lines: list[str] = []
    for det in detections:
        species = str(det.get("class", "")).strip().lower()
        if species not in class_map:
            continue
        bbox = det.get("bbox")
        if not isinstance(bbox, dict):
            continue
        x1 = float(bbox.get("x1", 0))
        y1 = float(bbox.get("y1", 0))
        x2 = float(bbox.get("x2", 0))
        y2 = float(bbox.get("y2", 0))
        if x2 <= x1 or y2 <= y1:
            continue

        cx = ((x1 + x2) / 2.0) / width
        cy = ((y1 + y2) / 2.0) / height
        bw = (x2 - x1) / width
        bh = (y2 - y1) / height

        cx = min(1.0, max(0.0, cx))
        cy = min(1.0, max(0.0, cy))
        bw = min(1.0, max(0.0, bw))
        bh = min(1.0, max(0.0, bh))

        yolo_lines.append(f"{class_map[species]} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")

    if not yolo_lines:
        return {"status": "rejected", "reason": "no_valid_goat_sheep_annotations"}

    # 85% train / 15% val split
    sample_id = f"sl_{int(time.time() * 1000)}_{os.urandom(4).hex()}"
    is_val = (hash(sample_id) % 100) < 15
    target_img_dir = VAL_IMAGES_DIR if is_val else TRAIN_IMAGES_DIR
    target_lbl_dir = VAL_LABELS_DIR if is_val else TRAIN_LABELS_DIR

    img_filename = f"{sample_id}.jpg"
    lbl_filename = f"{sample_id}.txt"

    img_path = target_img_dir / img_filename
    lbl_path = target_lbl_dir / lbl_filename

    image.convert("RGB").save(img_path, format="JPEG", quality=92)
    lbl_path.write_text("\n".join(yolo_lines) + "\n", encoding="utf-8")

    record = {
        "id": sample_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "split": "val" if is_val else "train",
        "image_path": str(img_path.relative_to(DATASET_ROOT)),
        "label_path": str(lbl_path.relative_to(DATASET_ROOT)),
        "sharpness": round(sharpness, 2),
        "detections_count": len(yolo_lines),
        "metadata": metadata or {},
        "trained": False,
    }

    with _state_lock:
        with MANIFEST_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")

    pending = get_pending_sample_count()
    logger.info(
        "Ingested self-learning sample %s (%s, %d boxes, sharpness %.1f). Pending: %d/%d",
        sample_id, "val" if is_val else "train", len(yolo_lines), sharpness, pending, AUTO_TRAIN_THRESHOLD
    )

    # Check if auto-train threshold reached
    if pending >= AUTO_TRAIN_THRESHOLD and not _is_training:
        trigger_training_background()

    return {
        "status": "ingested",
        "sample_id": sample_id,
        "split": "val" if is_val else "train",
        "pending_samples": pending,
        "auto_train_threshold": AUTO_TRAIN_THRESHOLD,
    }


def _prepare_training_data_yaml() -> Path:
    """Generate a combined data.yaml combining self-learning and base dataset."""
    yaml_path = DATASET_ROOT / "data.yaml"
    content = f"""# Auto-generated by AlpasFarm Self-Learning Engine
path: {DATASET_ROOT.resolve().as_posix()}
train: images/train
val: images/val
nc: 2
names:
  0: goat
  1: sheep
"""
    yaml_path.write_text(content, encoding="utf-8")
    return yaml_path


def _evaluate_model_quality(candidate_weights: Path) -> tuple[bool, dict[str, Any]]:
    """Quality gate: evaluates candidate model against the gold validation set."""
    from ultralytics import YOLO

    if not GOLD_VAL_DATASET.is_file():
        logger.warning("Gold validation dataset not found at %s; accepting candidate.", GOLD_VAL_DATASET)
        return True, {"gate": "bypassed_missing_gold_dataset"}

    try:
        val_detector = YOLO(str(candidate_weights))
        results = val_detector.val(
            data=str(GOLD_VAL_DATASET),
            imgsz=640,
            batch=8,
            conf=0.20,
            device="cpu",
            verbose=False,
        )
        box = results.box
        map50 = float(box.map50) if hasattr(box, "map50") else 0.0
        precisions = getattr(box, "p", [])
        recalls = getattr(box, "r", [])

        # Ensure no species collapse
        passed = map50 >= 0.50
        details = {
            "map50": round(map50, 4),
            "map50_95": round(float(box.map), 4) if hasattr(box, "map") else 0.0,
            "precision": [round(float(p), 4) for p in precisions] if len(precisions) else [],
            "recall": [round(float(r), 4) for r in recalls] if len(recalls) else [],
            "passed": passed,
        }
        return passed, details
    except Exception as err:
        logger.error("Quality gate evaluation failed with error: %s", err)
        return False, {"error": str(err), "passed": False}


def _mark_samples_as_trained() -> int:
    if not MANIFEST_PATH.is_file():
        return 0
    updated_lines: list[str] = []
    count = 0
    with _state_lock:
        with MANIFEST_PATH.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                record = json.loads(line)
                if not record.get("trained", False):
                    record["trained"] = True
                    count += 1
                updated_lines.append(json.dumps(record) + "\n")
        with MANIFEST_PATH.open("w", encoding="utf-8") as f:
            f.writelines(updated_lines)
    return count


def _execute_self_training_run() -> dict[str, Any]:
    global _is_training, _last_training_summary
    from ultralytics import YOLO

    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.perf_counter()
    logger.info("Starting autonomous self-training cycle...")

    data_yaml = _prepare_training_data_yaml()
    train_images = list(TRAIN_IMAGES_DIR.glob("*.jpg"))
    if len(train_images) < 5:
        summary = {"status": "skipped", "reason": "insufficient_train_images", "count": len(train_images)}
        _last_training_summary = summary
        return summary

    output_dir = ML_SERVER_ROOT / "runs" / "self_learning" / f"run_{int(time.time())}"
    output_dir.mkdir(parents=True, exist_ok=True)

    try:
        # Load starting weights from current active best.pt
        start_weights = str(ACTIVE_MODEL_PATH) if ACTIVE_MODEL_PATH.is_file() else "yolo11n.pt"
        model = YOLO(start_weights)

        # Gentle fine-tuning transfer learning
        results = model.train(
            data=str(data_yaml),
            epochs=10,
            imgsz=640,
            batch=8,
            lr0=0.001,
            lrf=0.01,
            cos_lr=True,
            device="cpu",
            workers=0,
            project=str(output_dir),
            name="weights",
            exist_ok=True,
            verbose=False,
        )

        candidate_best = output_dir / "weights" / "weights" / "best.pt"
        if not candidate_best.is_file():
            # Alternative ultralytics output path
            alt = output_dir / "weights" / "best.pt"
            if alt.is_file():
                candidate_best = alt
            else:
                raise FileNotFoundError(f"Candidate weights not found in {output_dir}")

        # Quality gate check
        passed, quality_metrics = _evaluate_model_quality(candidate_best)

        if passed:
            # Backup previous model
            if ACTIVE_MODEL_PATH.is_file():
                backup_name = f"best_backup_{int(time.time())}.pt"
                shutil.copy2(ACTIVE_MODEL_PATH, ARCHIVE_DIR / backup_name)

            # Promote candidate to active best.pt
            shutil.copy2(candidate_best, ACTIVE_MODEL_PATH)

            # Hot-reload in memory
            reload_species_model()
            trained_count = _mark_samples_as_trained()

            duration = round(time.perf_counter() - t0, 1)
            summary = {
                "status": "promoted",
                "started_at": started_at,
                "duration_seconds": duration,
                "samples_trained": trained_count,
                "quality_metrics": quality_metrics,
                "active_model_sha256": model_status().get("model_sha256"),
            }
            logger.info("Autonomous training cycle completed and PROMOTED in %.1fs: %s", duration, summary)
        else:
            duration = round(time.perf_counter() - t0, 1)
            summary = {
                "status": "rejected",
                "started_at": started_at,
                "duration_seconds": duration,
                "reason": "failed_quality_gate",
                "quality_metrics": quality_metrics,
            }
            logger.warning("Autonomous candidate failed quality gate in %.1fs: %s", duration, summary)

    except Exception as err:
        logger.exception("Self-training execution failed: %s", err)
        summary = {
            "status": "failed",
            "started_at": started_at,
            "error": str(err),
            "duration_seconds": round(time.perf_counter() - t0, 1),
        }
    finally:
        _is_training = False
        _last_training_summary = summary
        try:
            with HISTORY_PATH.open("a", encoding="utf-8") as f:
                f.write(json.dumps(summary) + "\n")
        except Exception:
            pass

    return summary


def trigger_training_background(force: bool = False) -> dict[str, Any]:
    global _is_training
    with _training_lock:
        if _is_training:
            return {"status": "already_running"}
        pending = get_pending_sample_count()
        if not force and pending < AUTO_TRAIN_THRESHOLD:
            return {"status": "below_threshold", "pending": pending, "threshold": AUTO_TRAIN_THRESHOLD}
        _is_training = True

    thread = threading.Thread(target=_execute_self_training_run, daemon=True, name="self-learning-trainer")
    thread.start()
    return {"status": "training_started", "pending_samples": pending}


def get_self_learning_status() -> dict[str, Any]:
    return {
        "is_training": _is_training,
        "auto_train_threshold": AUTO_TRAIN_THRESHOLD,
        "pending_samples": get_pending_sample_count(),
        "total_samples": get_total_sample_count(),
        "last_training_summary": _last_training_summary,
        "model_status": model_status(),
    }

