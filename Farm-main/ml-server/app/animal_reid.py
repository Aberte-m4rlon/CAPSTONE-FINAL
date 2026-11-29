"""Animal Visual Re-Identification & Prototype Learning Engine.

Enrolls animal profile photos and confirmed health-scanner frames into a
per-farm visual feature gallery using the goat/sheep YOLO backbone plus
multi-zone CIELAB/HSV coat and head descriptors, and identifies animals
during live camera or uploaded health scans.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

from app.species_detector import (
    IMAGE_SIZE,
    detect as detect_goat_sheep,
    load_person_guard_model,
    load_species_model,
)

logger = logging.getLogger("ml-server.reid")

ML_SERVER_ROOT = Path(__file__).resolve().parent.parent
REID_GALLERY_DIR = ML_SERVER_ROOT / "runs" / "reid_gallery"
REID_GALLERY_DIR.mkdir(parents=True, exist_ok=True)

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,96}$")
_gallery_lock = threading.RLock()
_model_infer_lock = threading.Lock()
MAX_CONFIRMED_SCANS_PER_ANIMAL = 7
BACKBONE_FEATURE_LAYERS = (4, 6, 8, 10)
DEEP_WEIGHT = 0.58
COLOR_WEIGHT = 0.42


def _safe_owner_path(owner_id: str) -> Path:
    clean = re.sub(r"[^A-Za-z0-9_-]", "_", (owner_id or "default").strip())[:96] or "default"
    return REID_GALLERY_DIR / f"{clean}.json"


def _load_gallery(owner_id: str) -> dict[str, Any]:
    path = _safe_owner_path(owner_id)
    if not path.is_file():
        return {"owner_id": owner_id, "animals": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("animals"), dict):
            return data
    except Exception as exc:
        logger.warning("Could not read ReID gallery for %s: %s", owner_id, exc)
    return {"owner_id": owner_id, "animals": {}}


def _save_gallery(owner_id: str, data: dict[str, Any]) -> None:
    path = _safe_owner_path(owner_id)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def _norm_species(value: str | None) -> str:
    s = str(value or "").strip().lower()
    if "sheep" in s:
        return "sheep"
    if "goat" in s:
        return "goat"
    return "unknown"


def _crop_primary_animal(
    image: Image.Image,
    include_identification: bool = False,
) -> tuple[Image.Image, str, list[str], list[str], float]:
    """Detect the primary goat/sheep in frame, extract OCR/QR if requested, and return cropped ROI."""
    rgb = image.convert("RGB")
    img_w, img_h = rgb.size
    best_bbox: tuple[float, float, float, float] | None = None
    best_species = "unknown"
    best_conf = 0.0
    qr_codes: list[str] = []
    eartags: list[str] = []

    try:
        det = detect_goat_sheep(rgb, include_identification=include_identification)
        preds = det.get("predictions") or []
        if preds:
            # Prefer largest * confidence central subject
            top = max(
                preds,
                key=lambda p: float(p.get("confidence", 0.0))
                * max(1.0, (float(p["bbox"]["x2"]) - float(p["bbox"]["x1"])) * (float(p["bbox"]["y2"]) - float(p["bbox"]["y1"]))),
            )
            bx = top.get("bbox") or {}
            best_bbox = (
                float(bx.get("x1", 0.0)),
                float(bx.get("y1", 0.0)),
                float(bx.get("x2", img_w)),
                float(bx.get("y2", img_h)),
            )
            best_species = _norm_species(top.get("class"))
            best_conf = float(top.get("confidence", 0.0))
            if include_identification:
                for p in preds:
                    for qr in p.get("qr_codes") or []:
                        if str(qr).strip():
                            qr_codes.append(str(qr).strip())
                    for tag in p.get("eartag_numbers") or []:
                        if str(tag).strip():
                            eartags.append(str(tag).strip())
    except Exception:
        pass

    if best_bbox is None:
        try:
            coco = load_person_guard_model()
            res = coco.predict(rgb, conf=0.35, imgsz=min(IMAGE_SIZE, 640), verbose=False)[0]
            if res.boxes is not None:
                best_area_conf = 0.0
                for b in res.boxes:
                    cls_name = str(res.names[int(b.cls[0])]).lower()
                    if cls_name not in {"goat", "sheep", "cow", "horse", "dog"}:
                        continue
                    conf = float(b.conf[0])
                    x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
                    score = conf * max(1.0, (x2 - x1) * (y2 - y1))
                    if score > best_area_conf:
                        best_area_conf = score
                        best_bbox = (x1, y1, x2, y2)
                        best_conf = conf
                        if cls_name in {"goat", "sheep"}:
                            best_species = cls_name
        except Exception:
            pass

    if best_bbox is not None:
        x1, y1, x2, y2 = best_bbox
        bw = max(16.0, x2 - x1)
        bh = max(16.0, y2 - y1)
        pad_x = bw * 0.04
        pad_y = bh * 0.04
        cx1 = max(0, int(round(x1 - pad_x)))
        cy1 = max(0, int(round(y1 - pad_y)))
        cx2 = min(img_w, int(round(x2 + pad_x)))
        cy2 = min(img_h, int(round(y2 + pad_y)))
        if cx2 - cx1 >= 24 and cy2 - cy1 >= 24:
            return rgb.crop((cx1, cy1, cx2, cy2)), best_species, qr_codes, eartags, best_conf

    # Tight portrait fallback: slight inner crop removes outer edges
    mx = int(img_w * 0.05)
    my = int(img_h * 0.05)
    if img_w - 2 * mx >= 32 and img_h - 2 * my >= 32:
        return rgb.crop((mx, my, img_w - mx, img_h - my)), best_species, qr_codes, eartags, best_conf
    return rgb, best_species, qr_codes, eartags, best_conf


def _extract_backbone_embedding(crop_rgb: Image.Image) -> np.ndarray:
    """Extract normalized 768-d deep multi-scale feature vector from the loaded goat/sheep YOLO backbone."""
    try:
        yolo = load_species_model()
    except Exception:
        yolo = load_person_guard_model()

    resized = crop_rgb.resize((224, 224), Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    tensor = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0)

    # Also evaluate horizontal flip for viewpoint symmetry robustness
    tensor_flip = torch.flip(tensor, dims=[3])
    batch = torch.cat([tensor, tensor_flip], dim=0)

    pooled_layers: list[torch.Tensor] = []
    hooks = []
    with _model_infer_lock:
        try:
            nn_model = yolo.model
            for layer_idx in BACKBONE_FEATURE_LAYERS:
                if layer_idx < len(nn_model.model):
                    def _make_hook(collector: list[torch.Tensor]):
                        def _hook(_mod: Any, _inp: Any, out: Any) -> None:
                            if isinstance(out, torch.Tensor):
                                pooled = F.adaptive_avg_pool2d(out, (1, 1)).flatten(1)
                                collector.append(F.normalize(pooled, dim=1))
                        return _hook

                    hooks.append(nn_model.model[layer_idx].register_forward_hook(_make_hook(pooled_layers)))
            with torch.no_grad():
                nn_model(batch)
        finally:
            for h in hooks:
                h.remove()

    if not pooled_layers:
        return np.zeros((1,), dtype=np.float32)

    concat = torch.cat(pooled_layers, dim=1)  # (2, D)
    averaged = F.normalize(concat.mean(dim=0, keepdim=True), dim=1).squeeze(0)
    return averaged.detach().cpu().numpy().astype(np.float32)


def _extract_coat_color_descriptor(crop_rgb: Image.Image) -> np.ndarray:
    """Extract multi-zone CIELAB + HSV coat/marking descriptor resilient to lighting intensity."""
    img = cv2.resize(np.asarray(crop_rgb, dtype=np.uint8), (192, 192), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB)
    hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)

    h = img.shape[0]
    zones = [
        (0, int(h * 0.45)),        # Head / ears / horns zone
        (int(h * 0.35), int(h * 0.85)),  # Neck / shoulder / coat body zone
        (0, h),                    # Full subject balance
    ]

    parts: list[np.ndarray] = []
    for y1, y2 in zones:
        lab_z = lab[y1:y2, :]
        hsv_z = hsv[y1:y2, :]
        # L (lightness 8 bins - helps distinguish dark/tan/white goats while coarse enough for lighting shift)
        hist_l = cv2.calcHist([lab_z], [0], None, [8], [0, 256]).flatten()
        # a, b chrominance 10x10 2D histogram
        hist_ab = cv2.calcHist([lab_z], [1, 2], None, [10, 10], [40, 216, 40, 216]).flatten()
        # H-S 12x4 histogram
        hist_hs = cv2.calcHist([hsv_z], [0, 1], None, [12, 4], [0, 180, 0, 256]).flatten()

        for sub in (hist_l, hist_ab, hist_hs):
            norm = float(np.linalg.norm(sub))
            parts.append((sub / norm if norm > 1e-8 else sub).astype(np.float32))

    vec = np.concatenate(parts).astype(np.float32)
    total_norm = float(np.linalg.norm(vec))
    return (vec / total_norm if total_norm > 1e-8 else vec).astype(np.float32)


def extract_animal_embedding(
    image: Image.Image,
    include_identification: bool = False,
) -> tuple[np.ndarray, str, list[str], list[str], float]:
    """Compute a fused L2-normalized embedding (deep YOLO features + multi-zone coat signature)."""
    crop, detected_species, qr_codes, eartags, det_conf = _crop_primary_animal(
        image, include_identification=include_identification
    )
    deep_vec = _extract_backbone_embedding(crop)
    color_vec = _extract_coat_color_descriptor(crop)
    fused = np.concatenate([
        deep_vec * float(np.sqrt(DEEP_WEIGHT)),
        color_vec * float(np.sqrt(COLOR_WEIGHT)),
    ]).astype(np.float32)
    norm = float(np.linalg.norm(fused))
    if norm > 1e-8:
        fused = fused / norm
    return fused, detected_species, qr_codes, eartags, det_conf


def _recompute_prototype(entry: dict[str, Any]) -> None:
    samples = entry.get("samples") or []
    if not samples:
        entry["centroid"] = []
        return
    acc: np.ndarray | None = None
    for sample in samples:
        vec = np.asarray(sample["vector"], dtype=np.float32)
        w = 1.6 if sample.get("source") == "profile_photo" else 1.0
        acc = vec * w if acc is None else (acc + vec * w)
    if acc is None:
        entry["centroid"] = []
        return
    norm = float(np.linalg.norm(acc))
    if norm > 1e-8:
        acc = acc / norm
    entry["centroid"] = [round(float(v), 6) for v in acc.tolist()]


def get_owner_gallery_status(owner_id: str) -> dict[str, Any]:
    with _gallery_lock:
        gallery = _load_gallery(owner_id)
        summary: dict[str, Any] = {}
        for aid, entry in (gallery.get("animals") or {}).items():
            summary[aid] = {
                "species": entry.get("species", "unknown"),
                "photo_tag": entry.get("photo_tag"),
                "sample_count": len(entry.get("samples") or []),
                "updated_at": entry.get("updated_at"),
            }
        return {"owner_id": owner_id, "animals": summary}


def enroll_animal_image(
    owner_id: str,
    animal_id: str,
    image: Image.Image,
    species: str | None = None,
    source: str = "profile_photo",
    photo_tag: str | None = None,
    image_hash: str | None = None,
) -> dict[str, Any]:
    if not _SAFE_ID_RE.match(animal_id or ""):
        raise ValueError("Invalid animal_id format.")

    embedding, det_species, _, _, _ = extract_animal_embedding(image, include_identification=False)
    resolved_species = _norm_species(species)
    if resolved_species == "unknown":
        resolved_species = det_species

    if not image_hash:
        buf_arr = np.asarray(image.resize((64, 64))).tobytes()
        image_hash = hashlib.sha256(buf_arr).hexdigest()[:24]

    vec_list = [round(float(v), 6) for v in embedding.tolist()]
    now_iso = datetime.now(timezone.utc).isoformat()

    with _gallery_lock:
        gallery = _load_gallery(owner_id)
        animals_map = gallery.setdefault("animals", {})
        entry = animals_map.setdefault(animal_id, {
            "species": resolved_species,
            "samples": [],
            "centroid": [],
            "photo_tag": None,
            "updated_at": now_iso,
        })
        if resolved_species != "unknown":
            entry["species"] = resolved_species

        samples: list[dict[str, Any]] = entry.get("samples") or []
        if source == "profile_photo":
            # Replace prior profile_photo slot cleanly when a user uploads a new profile photo
            samples = [s for s in samples if s.get("source") != "profile_photo" and s.get("hash") != image_hash]
            samples.insert(0, {
                "source": "profile_photo",
                "hash": image_hash,
                "vector": vec_list,
                "created_at": now_iso,
            })
            if photo_tag:
                entry["photo_tag"] = photo_tag
        else:
            if not any(s.get("hash") == image_hash for s in samples):
                samples.append({
                    "source": "confirmed_scan",
                    "hash": image_hash,
                    "vector": vec_list,
                    "created_at": now_iso,
                })
            # Preserve profile_photo + keep latest MAX_CONFIRMED_SCANS_PER_ANIMAL confirmed scan samples
            profile_samples = [s for s in samples if s.get("source") == "profile_photo"][:1]
            scan_samples = [s for s in samples if s.get("source") != "profile_photo"][-MAX_CONFIRMED_SCANS_PER_ANIMAL:]
            samples = profile_samples + scan_samples

        entry["samples"] = samples
        entry["updated_at"] = now_iso
        _recompute_prototype(entry)
        _save_gallery(owner_id, gallery)

        return {
            "enrolled": True,
            "animal_id": animal_id,
            "species": entry["species"],
            "sample_count": len(samples),
            "photo_tag": entry.get("photo_tag"),
        }


def remove_animal_from_gallery(owner_id: str, animal_id: str) -> dict[str, Any]:
    with _gallery_lock:
        gallery = _load_gallery(owner_id)
        animals_map = gallery.get("animals") or {}
        removed = animals_map.pop(animal_id, None) is not None
        if removed:
            if animals_map:
                _save_gallery(owner_id, gallery)
            else:
                _safe_owner_path(owner_id).unlink(missing_ok=True)
        return {"removed": removed, "animal_id": animal_id}


def identify_animal_from_image(
    owner_id: str,
    image: Image.Image,
    expected_species: str | None = None,
    candidate_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Identify which enrolled farm animal matches the frame via visual embeddings + eartag/QR."""
    query_vec, det_species, qr_codes, eartags, det_conf = extract_animal_embedding(
        image, include_identification=True
    )
    explicit_species = _norm_species(expected_species)
    target_species = explicit_species if explicit_species in ("goat", "sheep") else det_species

    allowed_ids = set(candidate_ids) if candidate_ids else None

    with _gallery_lock:
        gallery = _load_gallery(owner_id)
        animals_map = gallery.get("animals") or {}

    has_matching_explicit = explicit_species in ("goat", "sheep") and any(
        (allowed_ids is None or aid in allowed_ids)
        and _norm_species(e.get("species")) == explicit_species
        and bool(e.get("centroid"))
        and bool(e.get("samples"))
        for aid, e in animals_map.items()
    )

    scored: list[dict[str, Any]] = []
    for aid, entry in animals_map.items():
        if allowed_ids is not None and aid not in allowed_ids:
            continue
        entry_sp = _norm_species(entry.get("species"))
        if has_matching_explicit and entry_sp in ("goat", "sheep") and entry_sp != explicit_species:
            continue
        centroid = entry.get("centroid") or []
        samples = entry.get("samples") or []
        if not centroid or not samples:
            continue
        c_vec = np.asarray(centroid, dtype=np.float32)
        if c_vec.shape != query_vec.shape:
            continue

        centroid_sim = float(np.dot(query_vec, c_vec))
        best_sample_sim = max(
            float(np.dot(query_vec, np.asarray(s["vector"], dtype=np.float32)))
            for s in samples
            if len(s.get("vector") or []) == len(query_vec)
        )
        fused_score = 0.55 * best_sample_sim + 0.45 * centroid_sim
        if target_species in ("goat", "sheep") and entry_sp in ("goat", "sheep") and det_conf >= 0.65:
            # Gentle species prior without hiding candidates on ambiguous breeds/photos
            fused_score += 0.025 if entry_sp == target_species else -0.025
        scored.append({
            "animal_id": aid,
            "species": entry_sp,
            "score": round(max(0.0, min(1.0, fused_score)), 4),
            "sample_count": len(samples),
        })

    scored.sort(key=lambda item: item["score"], reverse=True)
    top = scored[0] if scored else None
    second_score = scored[1]["score"] if len(scored) > 1 else 0.0
    margin = (top["score"] - second_score) if top else 0.0

    identified = False
    if top is not None:
        if len(scored) == 1 and top["score"] >= 0.66:
            identified = True
        elif len(scored) >= 2 and (
            (top["score"] >= 0.72 and margin >= 0.032)
            or (top["score"] >= 0.85 and margin >= 0.015)
        ):
            identified = True

    return {
        "identified": identified,
        "animal_id": top["animal_id"] if identified and top else None,
        "confidence": top["score"] if top else 0.0,
        "margin": round(margin, 4),
        "detected_species": target_species,
        "detection_confidence": round(det_conf, 3),
        "qr_codes": qr_codes,
        "eartag_numbers": eartags,
        "enrolled_candidates": len(scored),
        "candidates": scored[:5],
    }
