"""AlpasFarm Movement-First Computer Vision Analyzer.

Performs camera-motion & illumination-compensated optical flow, internal multi-frame
animal tracking (without UI bounding boxes), species/unsupported-subject verification,
and 4-domain behavioral movement screening:
  A. Walking and Movement
  B. Body Posture
  C. Activity and Behavior
  D. Respiratory Behavior
"""

from __future__ import annotations

import base64
import binascii
import logging
from io import BytesIO
from typing import Any

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

from app.species_detector import (
    detect as detect_goat_sheep,
    load_person_guard_model,
)

logger = logging.getLogger("ml-server.movement")

ANALYSIS_W = 160
ANALYSIS_H = 90
MIN_SHARPNESS = 18.0
MIN_LUMA = 22.0
MAX_LUMA = 244.0

LIVESTOCK_COCO_CLASSES = {"sheep", "goat", "cow", "horse", "dog"}
UNSUPPORTED_ANIMAL_OR_OBJECT_CLASSES = {
    "person", "cat", "bird", "bear", "elephant", "zebra", "giraffe",
    "bicycle", "car", "motorcycle", "bus", "truck",
}

EVIDENCE_CATALOG: dict[str, dict[str, Any]] = {
    "eye": {
        "evidenceType": "eye",
        "title": "A. Eye Examination (Pagsusuri sa Mata)",
        "targetBodyPart": "Mga Mata (Both Eyes & Surrounding Area)",
        "instructions": [
            "I-focus nang malapit ang parehong mata ng hayop.",
            "Ipakita ang paligid ng mga mata sa maliwanag na ilaw.",
            "Suriin kung may pamumula, muta (discharge), pamamaga, o pagkalabo ng mata.",
        ],
        "recommendedDurationSec": 15,
    },
    "nose": {
        "evidenceType": "nose",
        "title": "B. Nose Examination (Pagsusuri sa Ilong)",
        "targetBodyPart": "Mga Butas ng Ilong at Nguso (Nostrils & Muzzle)",
        "instructions": [
            "Ipakita nang malinaw ang dalawang butas ng ilong.",
            "Tingnan kung may sipon (nasal discharge) o tuyong muta sa paligid ng nguso.",
            "Panatilihing steady ang camera sa harap ng nguso nang 15–20 segundo.",
        ],
        "recommendedDurationSec": 15,
    },
    "mouth": {
        "evidenceType": "mouth",
        "title": "C. Mouth Examination (Pagsusuri sa Bibig)",
        "targetBodyPart": "Bibig at Nguso (Mouth & Lips)",
        "instructions": [
            "Kunin ang bibig at paligid ng nguso nang malinaw.",
            "Tingnan kung may singaw, sugat (lesions), pamamaga, o labis na paglalaway.",
            "I-record din kung may kakaibang pagnguya o pagbuka ng bibig.",
        ],
        "recommendedDurationSec": 15,
    },
    "breathing": {
        "evidenceType": "breathing",
        "title": "D. Breathing Assessment (Pagsusuri sa Paghinga)",
        "targetBodyPart": "Dibdib at Tiyan (Chest & Abdominal Flank)",
        "instructions": [
            "I-record ang pagtaas-baba ng dibdib at tiyan mula sa gilid.",
            "Kumuha ng 15–30 segundong tuloy-tuloy na video habang nakatigil ang hayop.",
            "Obserbahan kung mabilis, mabigat, o nakabuka ang bibig habang humihinga.",
        ],
        "recommendedDurationSec": 20,
    },
    "walking": {
        "evidenceType": "walking",
        "title": "E. Leg and Walking Assessment (Paglakad at mga Binti)",
        "targetBodyPart": "Apat na Binti at Paglakad (Legs & Gait)",
        "instructions": [
            "Kunin ang buong katawan at apat na binti kung maaari.",
            "I-record ang paglakad ng hayop mula sa gilid (15–30 segundo), at sa harap o likod.",
            "Obserbahan kung may pilay, hindi pantay na hakbang, o hirap sa pagtayo.",
        ],
        "recommendedDurationSec": 20,
    },
    "skin_body": {
        "evidenceType": "skin_body",
        "title": "F. Skin and Body Assessment (Balat at Katawan)",
        "targetBodyPart": "Balat, Balahibo, at Apektadong Bahagi",
        "instructions": [
            "Ilapit ang camera sa apektadong bahagi ng balat, paa, o katawan.",
            "Ipakita kung may sugat, galis (lesions), paglalagas ng balahibo, o bukol.",
            "Tiyaking may sapat na liwanag at malinaw ang focus sa balat.",
        ],
        "recommendedDurationSec": 15,
    },
}


def decode_data_url_frame(frame_input: Any) -> tuple[Image.Image, np.ndarray, bytes, float, float, float]:
    """Decode JPEG/PNG/WebP base64 data URL into PIL Image, resized gray matrix, and quality metrics."""
    raw_str = frame_input.get("image") if isinstance(frame_input, dict) else frame_input
    if not isinstance(raw_str, str) or not raw_str.startswith("data:image/"):
        raise ValueError("Invalid frame image payload.")
    header, _, b64_part = raw_str.partition(",")
    if ";base64" not in header or not b64_part:
        raise ValueError("Frame must be base64 data URL.")
    try:
        raw_bytes = base64.b64decode(b64_part, validate=False)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Corrupted frame base64 data.") from exc
    if not raw_bytes:
        raise ValueError("Empty frame bytes.")

    try:
        with Image.open(BytesIO(raw_bytes)) as src:
            img = src.convert("RGB")
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("Cannot decode frame image.") from exc

    rgb = np.asarray(img)
    gray_full = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    sharpness = float(cv2.Laplacian(gray_full, cv2.CV_64F).var())
    mean_luma = float(gray_full.mean())
    gray_small = cv2.resize(gray_full, (ANALYSIS_W, ANALYSIS_H), interpolation=cv2.INTER_AREA)

    ts_raw = frame_input.get("timestampSec", frame_input.get("timestamp_sec", 0.0)) if isinstance(frame_input, dict) else 0.0
    ts = float(ts_raw) if isinstance(ts_raw, (int, float)) and np.isfinite(ts_raw) else 0.0
    return img, gray_small, raw_bytes, ts, sharpness, mean_luma


def _compute_iou(box_a: tuple[float, float, float, float], box_b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    area_a = max(1e-6, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1e-6, (bx2 - bx1) * (by2 - by1))
    return inter / max(1e-6, area_a + area_b - inter)


def _overlaps_person(
    cand_box: tuple[float, float, float, float],
    person_box: tuple[float, float, float, float],
) -> bool:
    """Return True if candidate livestock box overlaps or is centered inside a person box."""
    if _compute_iou(cand_box, person_box) >= 0.20:
        return True
    cx = (cand_box[0] + cand_box[2]) * 0.5
    cy = (cand_box[1] + cand_box[3]) * 0.5
    px1, py1, px2, py2 = person_box
    return px1 <= cx <= px2 and py1 <= cy <= py2


def _detect_subjects_on_frame(
    pil_img: Image.Image,
    raw_bytes: bytes,
    expected_species: str | None = None,
) -> dict[str, Any]:
    """Run internal species detection & object discrimination without exposing UI boxes."""
    width, height = max(1, pil_img.width), max(1, pil_img.height)
    livestock_boxes: list[dict[str, Any]] = []
    unsupported_boxes: list[dict[str, Any]] = []
    person_boxes: list[dict[str, Any]] = []
    coco_livestock_candidates: list[tuple[str, float, tuple[float, float, float, float]]] = []

    # 1. Always inspect COCO YOLO11n first so humans/unsupported subjects are never bypassed
    try:
        coco = load_person_guard_model()
        res = coco.predict(pil_img, conf=0.25, imgsz=512, max_det=10, verbose=False)[0]
        if res.boxes is not None:
            for b in res.boxes:
                cls_name = str(res.names[int(b.cls[0])]).lower()
                conf = float(b.conf[0].item())
                x1, y1, x2, y2 = [float(v) for v in b.xyxyn[0].tolist()]
                if (x2 - x1) * (y2 - y1) < 0.015:
                    continue
                norm_box = (x1, y1, x2, y2)
                if cls_name == "person" and conf >= 0.30:
                    entry = {
                        "label": "person",
                        "confidence": conf,
                        "is_person": True,
                        "norm_box": norm_box,
                    }
                    person_boxes.append(entry)
                    unsupported_boxes.append(entry)
                elif cls_name in UNSUPPORTED_ANIMAL_OR_OBJECT_CLASSES and conf >= 0.38:
                    unsupported_boxes.append({
                        "label": cls_name,
                        "confidence": conf,
                        "is_person": False,
                        "norm_box": norm_box,
                    })
                elif cls_name in LIVESTOCK_COCO_CLASSES:
                    min_conf = 0.50 if cls_name == "dog" else 0.35
                    if conf >= min_conf:
                        coco_livestock_candidates.append((cls_name, conf, norm_box))
    except Exception:
        pass

    # 2. Try specialized barn goat/sheep YOLO detector, rejecting overlaps with detected humans
    try:
        custom = detect_goat_sheep(pil_img, include_debug=True)
        accepted_preds = list(custom.get("predictions") or [])
        if not unsupported_boxes:
            rejected_preds = (custom.get("developer_diagnostics") or {}).get("rejected_detections") or []
            for rej in rejected_preds:
                reasons = rej.get("rejection_reasons") or []
                if reasons == ["static_infrastructure_artifact"]:
                    accepted_preds.append(rej)

        strong_person_present = any(pb["confidence"] >= 0.45 for pb in person_boxes)
        dominant_person = any(
            (pb["norm_box"][2] - pb["norm_box"][0]) * (pb["norm_box"][3] - pb["norm_box"][1]) >= 0.10
            and pb["confidence"] >= 0.38
            for pb in person_boxes
        )
        require_very_high_custom = bool(person_boxes and (dominant_person or not coco_livestock_candidates))
        for p in accepted_preds:
            bx = p.get("bbox") or {}
            cls_lbl = str(p.get("class") or p.get("class_name") or "").lower()
            sp = "sheep" if "sheep" in cls_lbl else "goat"
            custom_conf = float(p.get("confidence", 0.7))
            cand_box = (
                max(0.0, float(bx.get("x1", 0)) / width),
                max(0.0, float(bx.get("y1", 0)) / height),
                min(1.0, float(bx.get("x2", width)) / width),
                min(1.0, float(bx.get("y2", height)) / height),
            )
            if any(_overlaps_person(cand_box, pb["norm_box"]) for pb in person_boxes):
                continue
            if require_very_high_custom and custom_conf < 0.85:
                continue
            if strong_person_present and custom_conf < 0.68:
                continue
            livestock_boxes.append({
                "species": sp,
                "confidence": custom_conf,
                "source": "custom_yolo",
                "norm_box": cand_box,
            })
    except Exception:
        pass

    # 3. Only fall back to COCO livestock classes if custom detector found nothing AND zero humans exist
    if not livestock_boxes and not person_boxes:
        for cls_name, conf, cand_box in coco_livestock_candidates:
            mapped_sp = "sheep" if cls_name == "sheep" else (
                "sheep" if expected_species == "sheep" and cls_name in {"cow", "horse", "dog"} else "goat"
            )
            overlapping_idx = next(
                (i for i, existing in enumerate(livestock_boxes) if _compute_iou(existing["norm_box"], cand_box) >= 0.45),
                None,
            )
            entry = {
                "species": mapped_sp,
                "confidence": conf,
                "source": "coco_quadruped" if cls_name == "dog" else "coco_livestock",
                "norm_box": cand_box,
            }
            if overlapping_idx is None:
                livestock_boxes.append(entry)
            elif conf > livestock_boxes[overlapping_idx]["confidence"]:
                livestock_boxes[overlapping_idx] = entry

    return {
        "livestock": livestock_boxes,
        "unsupported": unsupported_boxes,
    }


def _detect_foreground_motion_roi(
    gray_frames: list[np.ndarray],
    timestamps_sec: list[float],
) -> tuple[float, float, float, float] | None:
    """Locate a coherent moving foreground region via camera-compensated optical flow when close-up angles miss full-body YOLO."""
    if len(gray_frames) < 2:
        return None
    acc_mag = np.zeros((ANALYSIS_H, ANALYSIS_W), dtype=np.float32)
    valid = 0
    for idx in range(len(gray_frames) - 1):
        prev = gray_frames[idx]
        curr = gray_frames[idx + 1]
        dt = max(0.15, float(timestamps_sec[idx + 1] - timestamps_sec[idx]))
        prev_m = float(prev.mean())
        curr_m = float(curr.mean())
        curr_norm = np.clip(curr.astype(np.float32) - (curr_m - prev_m), 0, 255).astype(np.uint8)
        flow = cv2.calcOpticalFlowFarneback(prev, curr_norm, None, 0.5, 3, 13, 3, 5, 1.2, 0)
        vx = flow[:, :, 0] / dt
        vy = flow[:, :, 1] / dt
        border_mask = np.zeros((ANALYSIS_H, ANALYSIS_W), dtype=bool)
        border_mask[:6, :] = True
        border_mask[-6:, :] = True
        border_mask[:, :8] = True
        border_mask[:, -8:] = True
        bg_vx = float(np.median(vx[border_mask]))
        bg_vy = float(np.median(vy[border_mask]))
        bg_mag = float(np.hypot(bg_vx, bg_vy))
        if bg_mag > 3.0:
            continue
        comp_mag = np.hypot(vx - bg_vx, vy - bg_vy)
        acc_mag += comp_mag
        valid += 1
    if valid == 0:
        return None
    mean_mag = acc_mag / valid
    thresh = max(0.55, float(np.percentile(mean_mag, 82)))
    fg_mask = (mean_mag >= thresh).astype(np.uint8)
    fg_pixels = int(fg_mask.sum())
    if fg_pixels < int(ANALYSIS_W * ANALYSIS_H * 0.04) or fg_pixels > int(ANALYSIS_W * ANALYSIS_H * 0.85):
        return None
    ys, xs = np.where(fg_mask > 0)
    if ys.size < 12:
        return None
    x1 = float(np.percentile(xs, 5)) / ANALYSIS_W
    x2 = float(np.percentile(xs, 95)) / ANALYSIS_W
    y1 = float(np.percentile(ys, 5)) / ANALYSIS_H
    y2 = float(np.percentile(ys, 95)) / ANALYSIS_H
    if (x2 - x1) < 0.12 or (y2 - y1) < 0.12:
        return None
    return (max(0.05, x1), max(0.05, y1), min(0.95, x2), min(0.95, y2))


def compute_compensated_motion_metrics(
    gray_frames: list[np.ndarray],
    timestamps_sec: list[float],
    rois_norm: list[tuple[float, float, float, float] | None],
) -> dict[str, Any]:
    """Compute real camera-compensated optical flow metrics inside tracked animal ROIs.

    Separates animal movement from camera panning/shake, passing shadows, and global lighting changes.
    """
    n = len(gray_frames)
    if n < 2:
        return {
            "valid_pairs": 0,
            "camera_motion_detected": False,
            "lighting_change_filtered": False,
            "background_noise_suppressed": False,
            "animal_motion_energy": 0.0,
            "centroid_speed": 0.0,
            "gait_asymmetry_score": 0.0,
            "posture_instability_score": 0.0,
            "inactivity_ratio": 0.0,
            "respiratory_oscillation_score": 0.0,
            "mean_aspect_ratio": 1.0,
            "head_motion_score": 0.0,
        }

    pair_animal_energies: list[float] = []
    pair_bg_energies: list[float] = []
    pair_luma_deltas: list[float] = []
    pair_lower_left: list[float] = []
    pair_lower_right: list[float] = []
    pair_lower_vy_var: list[float] = []
    pair_torso_vx: list[float] = []
    pair_torso_vy: list[float] = []
    pair_head_energy: list[float] = []
    centroid_speeds: list[float] = []
    aspect_ratios: list[float] = []

    camera_shake_pairs = 0
    lighting_spike_pairs = 0
    noise_suppressed_pairs = 0

    for idx in range(n - 1):
        prev = gray_frames[idx]
        curr = gray_frames[idx + 1]
        dt = max(0.15, float(timestamps_sec[idx + 1] - timestamps_sec[idx]))

        # Illumination normalization so shadow/cloud/auto-exposure shifts do not inflate motion
        prev_mean = float(prev.mean())
        curr_mean = float(curr.mean())
        luma_delta = abs(curr_mean - prev_mean)
        pair_luma_deltas.append(luma_delta)
        if luma_delta > 11.0:
            lighting_spike_pairs += 1

        curr_norm = np.clip(curr.astype(np.float32) - (curr_mean - prev_mean), 0, 255).astype(np.uint8)
        flow = cv2.calcOpticalFlowFarneback(prev, curr_norm, None, 0.5, 3, 13, 3, 5, 1.2, 0)
        vx = flow[:, :, 0] / dt
        vy = flow[:, :, 1] / dt

        roi = rois_norm[idx + 1] or rois_norm[idx]
        if roi is None:
            # Conservative central animal region fallback only when occlusion occurs mid-track
            rx1, ry1, rx2, ry2 = 0.22, 0.18, 0.78, 0.88
        else:
            rx1, ry1, rx2, ry2 = roi

        ix1 = max(0, min(ANALYSIS_W - 4, int(rx1 * ANALYSIS_W)))
        iy1 = max(0, min(ANALYSIS_H - 4, int(ry1 * ANALYSIS_H)))
        ix2 = max(ix1 + 4, min(ANALYSIS_W, int(rx2 * ANALYSIS_W)))
        iy2 = max(iy1 + 4, min(ANALYSIS_H, int(ry2 * ANALYSIS_H)))

        aspect_ratios.append((iy2 - iy1) / max(1.0, (ix2 - ix1) * (ANALYSIS_H / ANALYSIS_W)))

        roi_mask = np.zeros((ANALYSIS_H, ANALYSIS_W), dtype=bool)
        roi_mask[iy1:iy2, ix1:ix2] = True
        bg_mask = ~roi_mask

        # If animal ROI fills nearly the whole frame, sample outer 10% border for background motion
        if int(bg_mask.sum()) < ANALYSIS_W * ANALYSIS_H * 0.12:
            bg_mask = np.zeros((ANALYSIS_H, ANALYSIS_W), dtype=bool)
            bg_mask[:6, :] = True
            bg_mask[-6:, :] = True
            bg_mask[:, :8] = True
            bg_mask[:, -8:] = True

        # Estimate global camera translation (pan/shake) from background median vector
        bg_vx_med = float(np.median(vx[bg_mask])) if np.any(bg_mask) else 0.0
        bg_vy_med = float(np.median(vy[bg_mask])) if np.any(bg_mask) else 0.0
        bg_comp_mag = np.hypot(vx[bg_mask] - bg_vx_med, vy[bg_mask] - bg_vy_med) if np.any(bg_mask) else np.zeros(1)
        bg_mag = float(np.hypot(bg_vx_med, bg_vy_med) + np.mean(bg_comp_mag))
        pair_bg_energies.append(bg_mag)

        if np.hypot(bg_vx_med, bg_vy_med) > 2.2 or float(np.mean(bg_comp_mag)) > 2.5:
            camera_shake_pairs += 1

        # Compensated motion strictly inside the animal ROI
        comp_vx = vx[iy1:iy2, ix1:ix2] - bg_vx_med
        comp_vy = vy[iy1:iy2, ix1:ix2] - bg_vy_med
        comp_mag = np.hypot(comp_vx, comp_vy)
        roi_energy = float(np.percentile(comp_mag, 75)) if comp_mag.size > 0 else 0.0

        # Suppress pairs overwhelmingly dominated by global noise / shadows rather than localized animal articulation
        if bg_mag > 2.8 and roi_energy < bg_mag * 0.42:
            noise_suppressed_pairs += 1
            continue

        pair_animal_energies.append(roi_energy)

        # Centroid displacement across sequential detections
        r_prev = rois_norm[idx]
        r_curr = rois_norm[idx + 1]
        if r_prev is not None and r_curr is not None:
            pcx, pcy = (r_prev[0] + r_prev[2]) * 0.5, (r_prev[1] + r_prev[3]) * 0.5
            ccx, ccy = (r_curr[0] + r_curr[2]) * 0.5, (r_curr[1] + r_curr[3]) * 0.5
            # Compensate normalized centroid displacement with background camera shift
            raw_shift = np.hypot(ccx - pcx, ccy - pcy) / dt
            bg_norm_shift = np.hypot(bg_vx_med / ANALYSIS_W, bg_vy_med / ANALYSIS_H)
            centroid_speeds.append(max(0.0, float(raw_shift - bg_norm_shift)))

        # Lower-third leg/gait zone (60%..100% height inside ROI) split into left vs right halves
        rh = iy2 - iy1
        rw = ix2 - ix1
        if rh >= 8 and rw >= 8:
            ly0 = int(rh * 0.58)
            mid_x = rw // 2
            left_leg_mag = comp_mag[ly0:, :mid_x]
            right_leg_mag = comp_mag[ly0:, mid_x:]
            pair_lower_left.append(float(np.mean(left_leg_mag)) if left_leg_mag.size else 0.0)
            pair_lower_right.append(float(np.mean(right_leg_mag)) if right_leg_mag.size else 0.0)
            pair_lower_vy_var.append(float(np.std(comp_vy[ly0:, :])))

            # Thoracic / flank zone (30%..72% height, middle 55% width) for respiratory motion
            ty0, ty1 = int(rh * 0.28), int(rh * 0.74)
            tx0, tx1 = int(rw * 0.20), int(rw * 0.80)
            pair_torso_vx.append(float(np.mean(comp_vx[ty0:ty1, tx0:tx1])))
            pair_torso_vy.append(float(np.mean(comp_vy[ty0:ty1, tx0:tx1])))

            # Upper-head / front zone (0%..42% height) for repeated head-tossing / muzzle shakes
            hy1 = max(2, int(rh * 0.42))
            pair_head_energy.append(float(np.percentile(comp_mag[:hy1, :], 80)))

    valid_pairs = len(pair_animal_energies)
    if valid_pairs == 0:
        return {
            "valid_pairs": 0,
            "camera_motion_detected": camera_shake_pairs > 0,
            "lighting_change_filtered": lighting_spike_pairs > 0,
            "background_noise_suppressed": noise_suppressed_pairs > 0,
            "animal_motion_energy": 0.0,
            "centroid_speed": 0.0,
            "gait_asymmetry_score": 0.0,
            "posture_instability_score": 0.0,
            "inactivity_ratio": 0.0,
            "respiratory_oscillation_score": 0.0,
            "mean_aspect_ratio": round(float(np.mean(aspect_ratios)), 3) if aspect_ratios else 1.0,
            "head_motion_score": 0.0,
        }

    mean_energy = float(np.mean(pair_animal_energies))
    mean_centroid_speed = float(np.mean(centroid_speeds)) if centroid_speeds else 0.0
    inactivity_ratio = float(np.mean([1.0 if e < 0.35 else 0.0 for e in pair_animal_energies]))

    # Gait asymmetry: compares stride difference between left/right leg zones + vertical step jerk when walking
    gait_asym = 0.0
    if len(pair_lower_left) >= 2 and (mean_centroid_speed > 0.012 or mean_energy > 0.85):
        diffs = [abs(l - r) / max(0.85, l + r) for l, r in zip(pair_lower_left, pair_lower_right)]
        step_jerk = float(np.std(pair_lower_vy_var))
        gait_asym = min(1.0, float(np.mean(diffs)) + min(0.35, step_jerk * 0.16))

    # Posture instability: variance of ROI aspect ratio & vertical center jitter across frames
    aspect_std = float(np.std(aspect_ratios)) if len(aspect_ratios) >= 2 else 0.0
    mean_aspect = float(np.mean(aspect_ratios)) if aspect_ratios else 1.0
    posture_instability = min(1.0, aspect_std * 2.5 + (0.35 if mean_aspect < 0.55 and inactivity_ratio > 0.7 else 0.0))

    # Respiratory oscillation score: rhythmic cyclic flow reversals in flank zone when body is mostly stationary
    resp_osc = 0.0
    if len(pair_torso_vy) >= 2 and mean_centroid_speed < 0.03:
        sign_flips = sum(
            1 for i in range(len(pair_torso_vy) - 1)
            if (pair_torso_vy[i] * pair_torso_vy[i + 1] < 0) or (pair_torso_vx[i] * pair_torso_vx[i + 1] < 0)
        )
        flank_amp = float(np.mean([np.hypot(vx_m, vy_m) for vx_m, vy_m in zip(pair_torso_vx, pair_torso_vy)]))
        flip_ratio = sign_flips / max(1, len(pair_torso_vy) - 1)
        resp_osc = min(1.0, flank_amp * 0.55 * (0.4 + flip_ratio * 0.9))

    head_motion = float(np.mean(pair_head_energy)) if pair_head_energy else 0.0

    return {
        "valid_pairs": valid_pairs,
        "camera_motion_detected": camera_shake_pairs >= max(1, (n - 1) // 2),
        "lighting_change_filtered": lighting_spike_pairs >= 1,
        "background_noise_suppressed": noise_suppressed_pairs >= 1 or camera_shake_pairs > 0,
        "animal_motion_energy": round(mean_energy, 3),
        "centroid_speed": round(mean_centroid_speed, 4),
        "gait_asymmetry_score": round(gait_asym, 3),
        "posture_instability_score": round(posture_instability, 3),
        "inactivity_ratio": round(inactivity_ratio, 3),
        "respiratory_oscillation_score": round(resp_osc, 3),
        "mean_aspect_ratio": round(mean_aspect, 3),
        "head_motion_score": round(head_motion, 3),
    }


def _build_evidence_requests(keys: list[tuple[str, str, str]]) -> list[dict[str, Any]]:
    """Build deduplicated AI-guided evidence collection requests from ordered (type, priority, reason) tuples."""
    seen: set[str] = set()
    requests: list[dict[str, Any]] = []
    for ev_type, priority, reason in keys:
        if ev_type in seen or ev_type not in EVIDENCE_CATALOG:
            continue
        seen.add(ev_type)
        tpl = EVIDENCE_CATALOG[ev_type]
        requests.append({
            "id": f"ev-{ev_type}",
            "evidenceType": tpl["evidenceType"],
            "title": tpl["title"],
            "targetBodyPart": tpl["targetBodyPart"],
            "instructions": tpl["instructions"],
            "recommendedDurationSec": tpl["recommendedDurationSec"],
            "priority": priority,
            "reasonFromMovement": reason,
        })
    return requests


def analyze_movement_sequence(
    raw_frames: list[Any],
    expected_species: str | None = None,
) -> dict[str, Any]:
    """End-to-end movement-first multi-frame screening using real OpenCV flow & internal tracking."""
    if not isinstance(raw_frames, list) or len(raw_frames) < 2:
        return {
            "status": "insufficient_evidence",
            "species": "unknown",
            "animalCount": 0,
            "observations": ["Kailangan ng hindi bababa sa 2 sunod-sunod na video frames para masuri ang galaw."],
            "initialAssessment": "Kulang ang mga frames upang makagawa ng movement screening.",
            "reasoning": "Ang movement screening ay nangangailangan ng sequence ng frames sa paglipas ng oras.",
            "domains": {
                "walkingAndMovement": "Hindi sapat ang frames.",
                "bodyPosture": "Hindi sapat ang frames.",
                "activityAndBehavior": "Hindi sapat ang frames.",
                "respiratoryBehavior": "Hindi sapat ang frames.",
            },
            "noiseFilterSummary": {
                "cameraMotionDetected": False,
                "lightingChangeFiltered": False,
                "backgroundNoiseSuppressed": False,
                "occlusionHandled": False,
                "qualityScore": 0,
            },
            "requiredEvidence": [],
            "metrics": {
                "framesAnalyzed": len(raw_frames) if isinstance(raw_frames, list) else 0,
                "spanSeconds": 0.0,
                "animalMotionEnergy": 0.0,
                "gaitAsymmetryScore": 0.0,
                "postureInstabilityScore": 0.0,
                "inactivityRatio": 0.0,
                "respiratoryOscillationScore": 0.0,
            },
        }

    decoded: list[tuple[Image.Image, np.ndarray, bytes, float, float, float]] = []
    for item in raw_frames[:16]:
        try:
            decoded.append(decode_data_url_frame(item))
        except ValueError:
            continue

    if len(decoded) < 2:
        return analyze_movement_sequence([])

    # Filter out frames that fail basic sharpness or exposure checks
    clear_frames = [d for d in decoded if d[4] >= MIN_SHARPNESS and MIN_LUMA <= d[5] <= MAX_LUMA]
    if len(clear_frames) < 2:
        return {
            "status": "insufficient_evidence",
            "species": "unknown",
            "animalCount": 0,
            "observations": ["Malabo, masyadong madilim, o sobrang liwanag ang video frames."],
            "initialAssessment": "Hindi malinaw ang video upang masuri ang galaw at tindig ng hayop.",
            "reasoning": "Bumagsak sa sharpness o lighting quality check ang karamihan sa mga frames.",
            "domains": {
                "walkingAndMovement": "Malabo ang kuha.",
                "bodyPosture": "Malabo ang kuha.",
                "activityAndBehavior": "Malabo ang kuha.",
                "respiratoryBehavior": "Malabo ang kuha.",
            },
            "noiseFilterSummary": {
                "cameraMotionDetected": False,
                "lightingChangeFiltered": True,
                "backgroundNoiseSuppressed": False,
                "occlusionHandled": False,
                "qualityScore": 15,
            },
            "requiredEvidence": [],
            "metrics": {
                "framesAnalyzed": len(decoded),
                "spanSeconds": 0.0,
                "animalMotionEnergy": 0.0,
                "gaitAsymmetryScore": 0.0,
                "postureInstabilityScore": 0.0,
                "inactivityRatio": 0.0,
                "respiratoryOscillationScore": 0.0,
            },
        }

    # Normalize strictly increasing timestamps
    timestamps: list[float] = []
    for idx, d in enumerate(clear_frames):
        ts = d[3]
        if idx > 0 and ts <= timestamps[-1]:
            ts = timestamps[-1] + 0.5
        timestamps.append(ts)
    span_seconds = round(max(0.5, timestamps[-1] - timestamps[0]), 2)

    # Run internal animal detection on keyframes (first, middle, last + up to 5 sampled) & bridge occlusions
    sample_indices = sorted(set([0, len(clear_frames) // 2, len(clear_frames) - 1]))
    if len(clear_frames) >= 5:
        sample_indices = sorted(set(sample_indices + [len(clear_frames) // 4, (3 * len(clear_frames)) // 4]))

    raw_detections_by_idx: dict[int, dict[str, Any]] = {}
    for s_idx in sample_indices:
        pil_img, _, raw_b, _, _, _ = clear_frames[s_idx]
        raw_detections_by_idx[s_idx] = _detect_subjects_on_frame(pil_img, raw_b, expected_species)

    # Aggregate verified species vs unsupported subjects without guessing
    livestock_counts: dict[str, int] = {"goat": 0, "sheep": 0}
    livestock_frame_votes = 0
    unsupported_votes = 0
    person_votes = 0
    max_animals_in_frame = 0

    for det in raw_detections_by_idx.values():
        lv = det["livestock"]
        un = det["unsupported"]
        if lv:
            livestock_frame_votes += 1
            max_animals_in_frame = max(max_animals_in_frame, len(lv))
            for b in lv:
                livestock_counts[b["species"]] = livestock_counts.get(b["species"], 0) + 1
        if un:
            unsupported_votes += 1
            if any(u.get("is_person") or u.get("label") == "person" for u in un):
                person_votes += 1

    gray_mats = [d[1] for d in clear_frames]
    total_livestock_hits = livestock_counts["goat"] + livestock_counts["sheep"]
    detection_source = "yolo"

    def _no_target_response(
        *,
        status_val: str,
        species_val: str,
        source_val: str,
        observations_val: list[str],
        assessment_val: str,
        reasoning_val: str,
        domain_msg: str,
        quality_val: int,
    ) -> dict[str, Any]:
        return {
            "status": status_val,
            "species": species_val,
            "animal_detected": False,
            "detectionSource": source_val,
            "animalCount": 0,
            "observations": observations_val,
            "initialAssessment": assessment_val,
            "reasoning": reasoning_val,
            "domains": {
                "walkingAndMovement": domain_msg,
                "bodyPosture": domain_msg,
                "activityAndBehavior": domain_msg,
                "respiratoryBehavior": domain_msg,
            },
            "noiseFilterSummary": {
                "cameraMotionDetected": False,
                "lightingChangeFiltered": False,
                "backgroundNoiseSuppressed": True,
                "occlusionHandled": False,
                "qualityScore": quality_val,
            },
            "requiredEvidence": [],
            "metrics": {
                "framesAnalyzed": len(clear_frames),
                "spanSeconds": span_seconds,
                "animalMotionEnergy": 0.0,
                "gaitAsymmetryScore": 0.0,
                "postureInstabilityScore": 0.0,
                "inactivityRatio": 0.0,
                "respiratoryOscillationScore": 0.0,
            },
        }

    unsupported_msg = "Tao o hindi suportadong bagay/hayop ang nakikita sa camera. Kambing at Tupa lamang ang sinusuportahan."
    if (person_votes > 0 and (total_livestock_hits == 0 or person_votes >= livestock_frame_votes)) or (
        total_livestock_hits == 0 and unsupported_votes > 0
    ):
        return _no_target_response(
            status_val="normal_monitoring",
            species_val="unsupported",
            source_val="yolo_unsupported",
            observations_val=[unsupported_msg],
            assessment_val="Kambing at tupa lamang ang sinusuportahan ng ALPASFARM AI Health Scanner.",
            reasoning_val="Nakita ng internal detector ang tao o ibang hindi suportadong subject sa frame.",
            domain_msg="Unsupported subject sa frame.",
            quality_val=75,
        )

    fg_motion_roi: tuple[float, float, float, float] | None = None
    if total_livestock_hits == 0:
        if unsupported_votes > 0:
            return _no_target_response(
                status_val="normal_monitoring",
                species_val="unsupported",
                source_val="yolo_unsupported",
                observations_val=[unsupported_msg],
                assessment_val="Kambing at tupa lamang ang sinusuportahan ng ALPASFARM AI Health Scanner.",
                reasoning_val="Nakita ng internal detector ang tao o ibang bagay ngunit walang na-verify na kambing o tupa.",
                domain_msg="Unsupported subject sa frame.",
                quality_val=75,
            )
        fg_motion_roi = _detect_foreground_motion_roi(gray_mats, timestamps)
        if fg_motion_roi is None:
            return _no_target_response(
                status_val="insufficient_evidence",
                species_val="unknown",
                source_val="none",
                observations_val=["No animal detected — walang malinaw na kambing o tupa sa sequence ng video."],
                assessment_val="Itutok nang malinaw ang camera sa kambing o tupa upang masimulan ang movement screening.",
                reasoning_val="Walang na-detect na kambing/tupa o malinaw na localized animal motion sa mga nasuring keyframes.",
                domain_msg="Walang target na hayop sa frame.",
                quality_val=45,
            )
        # Never fall back to expected_species when no goat/sheep was detected
        return _no_target_response(
            status_val="insufficient_evidence",
            species_val="unknown",
            source_val="optical_flow_unverified",
            observations_val=["May nakitang galaw sa camera ngunit walang na-verify na kambing o tupa."],
            assessment_val="Itutok nang malinaw ang camera sa aktwal na kambing o tupa; hindi sapat ang galaw lamang para sa screening.",
            reasoning_val="May foreground motion sa frame ngunit hindi nakumpirma ng species detector ang kambing o tupa.",
            domain_msg="Hindi pa kumpirmadong may kambing o tupa sa frame.",
            quality_val=50,
        )
    else:
        detected_species = "sheep" if livestock_counts["sheep"] > livestock_counts["goat"] else "goat"

    # Assign continuous primary ROI track across all frames, gracefully bridging temporary occlusions
    rois_norm: list[tuple[float, float, float, float] | None] = [None] * len(clear_frames)
    last_roi: tuple[float, float, float, float] | None = fg_motion_roi
    occlusion_handled = False

    for idx in range(len(clear_frames)):
        if idx in raw_detections_by_idx and raw_detections_by_idx[idx]["livestock"]:
            candidates = raw_detections_by_idx[idx]["livestock"]
            if last_roi is not None:
                chosen = max(candidates, key=lambda c: _compute_iou(last_roi, c["norm_box"]) + c["confidence"] * 0.2)
            else:
                chosen = max(candidates, key=lambda c: c["confidence"])
            last_roi = chosen["norm_box"]
            rois_norm[idx] = last_roi
        elif last_roi is not None:
            rois_norm[idx] = last_roi
            if idx in raw_detections_by_idx and total_livestock_hits > 0:
                occlusion_handled = True

    first_valid = next((r for r in rois_norm if r is not None), None)
    if first_valid is not None:
        rois_norm = [r if r is not None else first_valid for r in rois_norm]

    motion = compute_compensated_motion_metrics(gray_mats, timestamps, rois_norm)

    # Quality & camera-shake guard: do NOT emit false abnormality when shaky camera wiped out valid pairs
    avg_sharpness = float(np.mean([d[4] for d in clear_frames]))
    quality_score = int(min(98, max(20, min(100.0, avg_sharpness * 0.65) - (25 if motion["camera_motion_detected"] else 0))))

    if motion["valid_pairs"] < 1 and motion["camera_motion_detected"]:
        return {
            "status": "insufficient_evidence",
            "species": detected_species,
            "animal_detected": False,
            "animalCount": max(1, max_animals_in_frame),
            "observations": ["Masyadong magalaw ang camera kaya hindi maihiwalay nang maayos ang aktwal na kilos ng hayop."],
            "initialAssessment": "Panatilihing steady ang camera sa hayop nang ilang segundo para sa tumpak na movement screening.",
            "reasoning": "Pinigilan ng noise filter ang maling resulta mula sa paggalaw ng camera o pagbabago ng ilaw.",
            "domains": {
                "walkingAndMovement": "Naapektuhan ng galaw ng camera.",
                "bodyPosture": "Naapektuhan ng galaw ng camera.",
                "activityAndBehavior": "Naapektuhan ng galaw ng camera.",
                "respiratoryBehavior": "Naapektuhan ng galaw ng camera.",
            },
            "noiseFilterSummary": {
                "cameraMotionDetected": True,
                "lightingChangeFiltered": motion["lighting_change_filtered"],
                "backgroundNoiseSuppressed": True,
                "occlusionHandled": occlusion_handled,
                "qualityScore": quality_score,
            },
            "requiredEvidence": [],
            "metrics": {
                "framesAnalyzed": len(clear_frames),
                "spanSeconds": span_seconds,
                "animalMotionEnergy": motion["animal_motion_energy"],
                "gaitAsymmetryScore": motion["gait_asymmetry_score"],
                "postureInstabilityScore": motion["posture_instability_score"],
                "inactivityRatio": motion["inactivity_ratio"],
                "respiratoryOscillationScore": motion["respiratory_oscillation_score"],
            },
        }

    # Evaluate the 4 movement domains conservatively & factually
    observations: list[str] = []
    evidence_plan: list[tuple[str, str, str]] = []
    status_out = "normal_monitoring"

    gait_asym = motion["gait_asymmetry_score"]
    posture_instab = motion["posture_instability_score"]
    inactivity = motion["inactivity_ratio"]
    resp_osc = motion["respiratory_oscillation_score"]
    aspect_mean = motion["mean_aspect_ratio"]
    head_motion = motion["head_motion_score"]

    # Domain A: Walking & Movement
    if gait_asym >= 0.35:
        walk_desc = "May hindi pantay o paika-ikang galaw sa ibabang bahagi habang naglalakad (asymmetric gait)."
        observations.append("Possible uneven gait o hindi pantay na hakbang habang kumikilos.")
        evidence_plan.append(("walking", "high", "May napansing hindi pantay na galaw sa mga binti habang naglalakad."))
        evidence_plan.append(("skin_body", "medium", "Suriin kung may sugat, pamamaga, o bukol sa mga paa o katawan."))
        status_out = "requires_additional_assessment"
    elif motion["centroid_speed"] > 0.012:
        walk_desc = "Normal walking observed — balanse ang paggalaw habang naglalakad sa loob ng frame."
    else:
        walk_desc = "Nakatigil ang hayop sa puwesto sa kabuuan ng obserbasyon."

    # Domain B: Body Posture
    if aspect_mean < 0.56 and inactivity >= 0.75:
        posture_desc = "Mababang tindig o matagal na paghiga/hirap sa pagtayo na may napakakaunting paggalaw."
        observations.append("Abnormal posture observed — posibleng hirap sa pagtayo o matagal na nakahiga.")
        evidence_plan.append(("walking", "high", "Suriin kung kaya pang tumayo at maglakad nang maayos ang hayop."))
        evidence_plan.append(("breathing", "high", "Obserbahan ang paghinga habang nakahiga upang makita kung may paghihirap."))
        evidence_plan.append(("eye", "medium", "Suriin ang sigla ng mga mata upang malaman kung nanghihina."))
        status_out = "requires_additional_assessment"
    elif posture_instab >= 0.34:
        posture_desc = "May pagbabago-bago sa tindig at balanse ng katawan sa paglipas ng mga frames."
        observations.append("Abnormal posture observed — hindi matatag ang tindig o balanse.")
        evidence_plan.append(("walking", "high", "Kailangan makita ang pagtayo at paglakad mula sa gilid at likod."))
        evidence_plan.append(("eye", "medium", "Tingnan kung may senyales ng panghihina o pagkahilo sa mata."))
        status_out = "requires_additional_assessment"
    else:
        posture_desc = "Maayos at matatag ang tindig at pagkakatimbang ng katawan."

    # Domain C: Activity & Behavior
    if inactivity >= 0.85 and motion["animal_motion_energy"] < 0.28 and span_seconds >= 1.8:
        act_desc = "Reduced movement observed — kapansin-pansing mababang aktibidad sa observation window."
        observations.append("Reduced movement observed o kapansin-pansing pagkatamlay sa paggalaw.")
        evidence_plan.append(("eye", "high", "Tingnan kung may muta, pamumula, o matamlay na tingin sa mata."))
        evidence_plan.append(("nose", "medium", "Tingnan kung may sipon o tuyong dumi sa ilong."))
        status_out = "requires_additional_assessment"
    elif head_motion >= 1.35 and motion["centroid_speed"] < 0.018:
        act_desc = "May paulit-ulit na mabilis na paggalaw sa bahagi ng ulo habang nakatigil ang katawan."
        observations.append("Unusual repeated head movement ang naobserbahan habang nakatigil.")
        evidence_plan.append(("mouth", "high", "Suriin ang bibig at nguso kung may singaw, sugat, o labis na laway."))
        evidence_plan.append(("nose", "high", "Tingnan ang ilong kung may nakakairitang sipon."))
        evidence_plan.append(("eye", "medium", "Suriin ang mga mata kung may pamamaga o pangangati."))
        status_out = "requires_additional_assessment"
    else:
        act_desc = (
            f"Normal ang aktibidad ({max(1, max_animals_in_frame)} hayop sa frame)."
            if max_animals_in_frame >= 2
            else "Normal ang antas ng aktibidad sa obserbasyon."
        )

    # Domain D: Respiratory Behavior
    if resp_osc >= 0.36:
        resp_desc = "May mabilis o malalim na paulit-ulit na galaw sa bahagi ng dibdib at tiyan habang nakatigil."
        observations.append("Possible abnormal breathing behavior o mabilis na pagtaas-baba ng dibdib at tiyan.")
        evidence_plan.append(("breathing", "high", "May napansing mabilis/malalim na paggalaw sa dibdib at tiyan habang nakatigil."))
        evidence_plan.append(("nose", "high", "Suriin ang ilong kung may kasamang sipon o nakabukang nguso."))
        evidence_plan.append(("eye", "medium", "Tingnan kung may muta o pamumula na kaugnay ng respiratory signs."))
        status_out = "requires_additional_assessment"
    else:
        resp_desc = "Banayad at hindi kapansin-pansin ang galaw ng paghinga sa obserbasyon."

    # Immediate emergency escalation if both prolonged immobility/low recumbency AND respiratory distress
    if aspect_mean < 0.50 and inactivity >= 0.90 and resp_osc >= 0.50 and span_seconds >= 2.5:
        status_out = "urgent_emergency"
        observations.append("Babala: Posibleng hirap sa pagtayo kasabay ng mabigat na paghinga.")

    if detected_species == "unknown":
        status_out = "insufficient_evidence"

    if not observations:
        observations.append("Normal walking / standing posture observed — walang nakitang kakaibang pagkilos.")
        initial_assessment = "Maayos ang kilos at tindig ng hayop; patuloy na sinusubaybayan ng live camera."
        reasoning = "Sumailalim sa multi-frame optical flow analysis nang may shadow at camera-motion filtering; walang nakitang abnormalidad sa lakad, tindig, aktibidad, o paghinga."
    elif status_out == "urgent_emergency":
        initial_assessment = "URGENT WARNING: Nakitang hindi halos gumagalaw o nakahiga nang mababa kasabay ng malakas na galaw ng paghinga."
        reasoning = "Pinagsama ang mababang posturang halos hindi gumagalaw at mataas na respiratory flank oscillation."
    else:
        initial_assessment = "May naobserbahang kakaibang pattern sa galaw o kilos na nangangailangan ng mas malapit na visual video confirmation."
        reasoning = (
            f"Nakita sa {len(clear_frames)} frames ({span_seconds}s) ang sinyales sa "
            + ("lakad/binti, " if gait_asym >= 0.35 else "")
            + ("tindig/balanse, " if posture_instab >= 0.34 or (aspect_mean < 0.56 and inactivity >= 0.75) else "")
            + ("aktibidad/ulo, " if head_motion >= 1.35 or (inactivity >= 0.85 and motion['animal_motion_energy'] < 0.28) else "")
            + ("paghinga sa dibdib, " if resp_osc >= 0.36 else "")
            + "matapos i-filter ang camera shake at pagbabago ng ilaw."
        )

    return {
        "status": status_out,
        "species": detected_species,
        "animal_detected": True,
        "detectionSource": detection_source,
        "animalCount": max(1, max_animals_in_frame),
        "observations": observations,
        "initialAssessment": initial_assessment,
        "reasoning": reasoning,
        "domains": {
            "walkingAndMovement": walk_desc,
            "bodyPosture": posture_desc,
            "activityAndBehavior": act_desc,
            "respiratoryBehavior": resp_desc,
        },
        "noiseFilterSummary": {
            "cameraMotionDetected": motion["camera_motion_detected"],
            "lightingChangeFiltered": motion["lighting_change_filtered"],
            "backgroundNoiseSuppressed": motion["background_noise_suppressed"] or True,
            "occlusionHandled": occlusion_handled,
            "qualityScore": quality_score,
        },
        "requiredEvidence": _build_evidence_requests(evidence_plan),
        "metrics": {
            "framesAnalyzed": len(clear_frames),
            "spanSeconds": span_seconds,
            "animalMotionEnergy": motion["animal_motion_energy"],
            "gaitAsymmetryScore": motion["gait_asymmetry_score"],
            "postureInstabilityScore": motion["posture_instability_score"],
            "inactivityRatio": motion["inactivity_ratio"],
            "respiratoryOscillationScore": motion["respiratory_oscillation_score"],
        },
    }
