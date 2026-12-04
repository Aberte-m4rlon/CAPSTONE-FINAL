# ── main.py ── AlpasFarm ML Inference Server ──────────────────────────────────
# NOTE: The Python 3.14 monkey-patch is NOT applied here because the Docker
#       image uses Python 3.10-slim. The patch would break _eval_type on 3.10.
#       It is only needed when running locally with Python 3.14+.

import os
import sys
import logging
import threading
import ipaddress

# Apply monkey-patch ONLY on Python 3.14+
if sys.version_info >= (3, 14):
    import typing
    _orig_eval_type = getattr(typing, "_eval_type", None)
    if _orig_eval_type:
        def _patched_eval_type(t, globalns=None, localns=None, type_params=None, *args, **kwargs):
            kwargs.pop("prefer_fwd_module", None)
            try:
                return _orig_eval_type(t, globalns, localns, type_params, *args, **kwargs)
            except TypeError:
                return _orig_eval_type(t, globalns, localns)
        typing._eval_type = _patched_eval_type

from fastapi import FastAPI, UploadFile, File, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from app.species_detector import (
    MAX_IMAGE_BYTES,
    InvalidImage,
    SpeciesModelUnavailable,
    decode_image,
    detect as detect_goat_sheep,
    load_species_model,
    load_person_guard_model,
    inference_diagnostics as species_inference_diagnostics,
    model_status as goat_sheep_model_status,
    verify_species_api_key,
)
from app.self_learning import (
    get_self_learning_status,
    ingest_sample as ingest_self_learning_sample,
    trigger_training_background,
)
from app.animal_reid import (
    enroll_animal_image,
    get_owner_gallery_status,
    identify_animal_from_image,
    remove_animal_from_gallery,
)
from app.activity_classifier import InvalidActivityClip, model_status as sheep_activity_model_status, predict_activity
from app import config

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ml-server")

app = FastAPI(
    title="AlpasFarm ML Inference Server",
    description="Private camera service for goat/sheep detection and sheep activity analysis.",
    version="1.0.0"
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_origin_regex=config.ALLOWED_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# Background model loading — non-blocking so Cloud Run health check passes immediately
def _load_species_detector_background():
    try:
        load_species_model()
        logger.info("Strict goat/sheep detector loaded in background.")
    except SpeciesModelUnavailable as e:
        logger.info("Strict goat/sheep detector is unavailable: %s", e)
    try:
        load_person_guard_model()
        logger.info("COCO person guard loaded in background.")
    except SpeciesModelUnavailable as e:
        logger.error("Person guard is unavailable; animal inference will stay disabled: %s", e)

@app.on_event("startup")
async def startup_event():
    logger.info("FastAPI server starting — launching background model loader...")
    thread = threading.Thread(target=_load_species_detector_background, daemon=True)
    thread.start()
    logger.info("ML server startup completed (model loading in background).")

# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "species_model": goat_sheep_model_status(), "activity_model": sheep_activity_model_status()}


@app.get("/api/v1/detect/health")
async def species_detector_health():
    """Load and report only the configured goat/sheep detector; no fallback is reported as ready."""
    model = goat_sheep_model_status()
    if model["weights_present"] and not model["model_loaded"]:
        try:
            await run_in_threadpool(load_species_model)
        except SpeciesModelUnavailable:
            pass
    model = goat_sheep_model_status()
    return {
        "status": "ready" if model["model_loaded"] else "model_unavailable",
        "model_loaded": model["model_loaded"],
        "weights_present": model["weights_present"],
        "model_error": model["model_error"],
        "model_version": model["version"],
        "classes": model["classes"],
        "model_sha256": model["model_sha256"],
        "image_size": model["image_size"],
        "confidence_threshold": model["confidence_threshold"],
    }


@app.get("/api/v1/detect/diagnostics")
async def species_detector_diagnostics(x_api_key: str | None = Header(default=None)):
    """Expose aggregate server inference telemetry only through the private API key."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")
    model = goat_sheep_model_status()
    return {
        "model_loaded": model["model_loaded"],
        "model_version": model["version"],
        "model_sha256": model["model_sha256"],
        "image_size": model["image_size"],
        "confidence_threshold": model["confidence_threshold"],
        "diagnostics": species_inference_diagnostics(),
    }


def _developer_diagnostics_allowed(request: Request) -> bool:
    if os.getenv("ML_DIAGNOSTICS_ENABLED", "0").strip().lower() not in {"1", "true", "yes", "on"}:
        return False
    host = request.client.host if request.client else ""
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


@app.post("/api/v1/detect")
async def detect_registered_species(
    request: Request,
    image: UploadFile = File(...),
    x_api_key: str | None = Header(default=None),
    diagnostics: bool = Query(default=False),
    identification: bool = Query(default=False),
):
    """Detect goat/sheep boxes only when the configured private weights are available."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    if diagnostics:
        if not _developer_diagnostics_allowed(request):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")

    contents = await image.read(MAX_IMAGE_BYTES + 1)
    await image.close()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Image exceeds the upload limit.")
    try:
        decoded = decode_image(contents, image.content_type)
    except InvalidImage as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))

    try:
        detect_kwargs: dict[str, Any] = {"include_debug": diagnostics}
        if identification:
            detect_kwargs["include_identification"] = True
        return await run_in_threadpool(
            detect_goat_sheep,
            decoded,
            **detect_kwargs,
        )
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")
    except RuntimeError:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Species inference failed.")


@app.get("/api/v1/activity/health")
async def sheep_activity_health():
    """Report the optional sheep-only activity baseline independently of species readiness."""
    return sheep_activity_model_status()


@app.post("/api/v1/activity/predict")
async def predict_sheep_activity(
    request: Request,
    x_api_key: str | None = Header(default=None),
):
    """Estimate one of five sheep activities from a short camera frame sequence."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Activity model service is not configured.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Activity request must be valid JSON.")
    try:
        return await run_in_threadpool(predict_activity, payload)
    except InvalidActivityClip as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Sheep activity model is not configured.")
    except RuntimeError:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Sheep activity inference failed.")


# ── Self-Learning Endpoints ───────────────────────────────────────────────────

@app.get("/api/v1/self-learning/status")
async def self_learning_status(x_api_key: str | None = Header(default=None)):
    """Return telemetry on continuous self-learning dataset pools and training status."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")
    return get_self_learning_status()


@app.post("/api/v1/self-learning/ingest")
async def self_learning_ingest(
    image: UploadFile = File(...),
    annotations: str = Query(default="[]"),
    source: str = Query(default="camera_gateway"),
    x_api_key: str | None = Header(default=None),
):
    """Ingest a verified live camera detection frame into the continuous learning pool."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    contents = await image.read(MAX_IMAGE_BYTES + 1)
    await image.close()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Image exceeds the upload limit.")

    try:
        decoded = decode_image(contents, image.content_type)
    except InvalidImage as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error))

    import json
    try:
        parsed_annotations = json.loads(annotations)
        if not isinstance(parsed_annotations, list):
            parsed_annotations = [parsed_annotations]
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid annotations JSON.")

    result = await run_in_threadpool(
        ingest_self_learning_sample,
        decoded,
        parsed_annotations,
        source=source,
    )
    return result


@app.post("/api/v1/self-learning/train")
async def self_learning_train_trigger(
    force: bool = Query(default=False),
    x_api_key: str | None = Header(default=None),
):
    """Trigger an autonomous background training and evaluation cycle."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    return trigger_training_background(force=force)


# ── AI Veterinary Assistance & Controlled Self-Learning Endpoints ─────────────

from app.vet_health_engine import (
    FrameObservation,
    analyze_temporal_symptom_consistency,
    calculate_veterinary_risk,
    compute_classification_metrics,
    create_leak_free_dataset_splits,
    vet_model_registry,
    VET_SYMPTOM_CATEGORIES,
)


@app.get("/api/v1/vet/symptom-categories")
async def get_symptom_categories():
    """Return standard veterinary symptom taxonomy for goats and sheep."""
    return {"categories": VET_SYMPTOM_CATEGORIES}


@app.post("/api/v1/vet/temporal-analysis")
async def analyze_video_observations(request: Request):
    """Analyze temporal consistency of detected visual symptoms across video frames."""
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    raw_frames = payload.get("frames", [])
    observations = []
    for item in raw_frames:
        observations.append(
            FrameObservation(
                frame_index=item.get("frame_index", 0),
                timestamp_sec=item.get("timestamp_sec", 0.0),
                detected_signs=item.get("detected_signs", []),
                confidence=item.get("confidence", 0.85),
                sharpness_score=item.get("sharpness_score", 80.0),
                is_clear=item.get("is_clear", True),
            )
        )

    temporal_result = analyze_temporal_symptom_consistency(
        observations,
        min_confirm_frames=payload.get("min_confirm_frames", 2),
        min_sharpness=payload.get("min_sharpness", 25.0),
    )

    risk_assessment = calculate_veterinary_risk(
        species=payload.get("species", "goat"),
        symptoms=temporal_result.confirmed_symptoms,
        evidence_quality=temporal_result.evidence_quality,
        has_emergency_signs=payload.get("has_emergency_signs", False),
    )

    return {
        "temporal_consistency": temporal_result.explanation,
        "confirmed_symptoms": temporal_result.confirmed_symptoms,
        "transient_observations": temporal_result.transient_observations,
        "consistency_score": temporal_result.consistency_score,
        "evidence_quality": temporal_result.evidence_quality,
        "timeline": temporal_result.timeline,
        "risk_assessment": risk_assessment,
    }


@app.post("/api/v1/vet/evaluate-dataset")
async def evaluate_vet_dataset(request: Request):
    """Verify dataset train/val/test splits and compute classification metrics."""
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    y_true = payload.get("y_true", [])
    y_pred = payload.get("y_pred", [])
    classes = payload.get("classes", ["eye", "nose_mouth", "skin_coat", "body_posture", "normal"])

    metrics = compute_classification_metrics(y_true, y_pred, classes)
    return metrics


@app.get("/api/v1/vet/model-registry")
async def get_vet_model_registry():
    """Return model version registry with active model and history."""
    return {
        "active_version": vet_model_registry.active_version,
        "history": vet_model_registry.history,
    }


@app.post("/api/v1/vet/promote")
async def promote_vet_candidate(request: Request):
    """Promote candidate model version only if it meets the validation quality gate."""
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    version = payload.get("version", "")
    macro_f1 = float(payload.get("macro_f1", 0.0))
    success = vet_model_registry.promote_candidate(version, macro_f1)
    if not success:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Candidate did not pass the baseline quality gate.")
    return {"success": True, "active_version": vet_model_registry.active_version}


@app.post("/api/v1/vet/rollback")
async def rollback_vet_model():
    """Roll back to the previous production model."""
    active = vet_model_registry.rollback()
    if not active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No prior version available for rollback.")
    return {"success": True, "active_version": active}


_COCO_FALLBACK_MODEL = None


def _get_coco_fallback_model():
    global _COCO_FALLBACK_MODEL
    if _COCO_FALLBACK_MODEL is None:
        from ultralytics import YOLO
        _COCO_FALLBACK_MODEL = YOLO("/app/yolo11n.pt")
    return _COCO_FALLBACK_MODEL


def _box_iou_norm(box_a: tuple[float, float, float, float], box_b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    area_a = max(1e-6, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1e-6, (bx2 - bx1) * (by2 - by1))
    return inter / max(1e-6, area_a + area_b - inter)


def _overlaps_person_norm(cand_box: tuple[float, float, float, float], person_box: tuple[float, float, float, float]) -> bool:
    if _box_iou_norm(cand_box, person_box) >= 0.25:
        return True
    cx = (cand_box[0] + cand_box[2]) * 0.5
    cy = (cand_box[1] + cand_box[3]) * 0.5
    return person_box[0] <= cx <= person_box[2] and person_box[1] <= cy <= person_box[3]


def _run_closeup_detection(raw: bytes, expected_species: str = "goat"):
    from io import BytesIO
    from PIL import Image

    img = Image.open(BytesIO(raw)).convert("RGB")

    # 1. Inspect COCO YOLO11n first for humans ("person") and unsupported objects
    person_boxes: list[tuple[float, float, float, float]] = []
    coco_boxes: list[tuple[str, float, list[float]]] = []
    try:
        coco_model = load_person_guard_model()
        coco_res = coco_model.predict(img, conf=0.25, verbose=False)[0]
        if coco_res.boxes is not None:
            for b in coco_res.boxes:
                cls_name = str(coco_res.names[int(b.cls[0])]).lower()
                conf = float(b.conf[0])
                xyxyn = b.xyxyn[0].tolist()
                if cls_name == "person" and conf >= 0.32:
                    person_boxes.append((float(xyxyn[0]), float(xyxyn[1]), float(xyxyn[2]), float(xyxyn[3])))
                else:
                    coco_boxes.append((cls_name, conf, xyxyn))
    except Exception:
        pass

    animal_classes = {"sheep", "cow", "horse", "dog", "goat"}
    has_dominant_person = any((pb[2] - pb[0]) * (pb[3] - pb[1]) >= 0.10 for pb in person_boxes)
    has_coco_livestock = any(cls_name in animal_classes and conf >= 0.40 for cls_name, conf, _ in coco_boxes)
    if person_boxes and (has_dominant_person or not has_coco_livestock):
        return {"animal_visible": False, "species": "unsupported", "head_bbox": None, "source": "person_guard"}

    # 2. Try custom goat/sheep detector, rejecting candidates on humans or weak conf alongside a person
    try:
        custom = detect_goat_sheep(img)
        preds = custom.get("predictions") or []
        img_w = max(1, int((custom.get("image") or {}).get("width") or 1))
        img_h = max(1, int((custom.get("image") or {}).get("height") or 1))
        filtered_preds = []
        for p in preds:
            bx = p.get("bbox") or {}
            cand_norm = (
                float(bx.get("x1", 0)) / img_w,
                float(bx.get("y1", 0)) / img_h,
                float(bx.get("x2", 0)) / img_w,
                float(bx.get("y2", 0)) / img_h,
            )
            p_conf = float(p.get("confidence", 0.0))
            if any(_overlaps_person_norm(cand_norm, pb) for pb in person_boxes):
                continue
            if person_boxes and p_conf < 0.65:
                continue
            filtered_preds.append(p)

        if filtered_preds:
            top = max(filtered_preds, key=lambda p: float(p.get("confidence", 0.0)))
            bx = top.get("bbox") or {}
            x1 = float(bx.get("x1", 0))
            y1 = float(bx.get("y1", 0))
            x2 = float(bx.get("x2", 0))
            y2 = float(bx.get("y2", 0))
            x_pct = max(0.0, min(97.0, (x1 / img_w) * 100.0))
            y_pct = max(0.0, min(97.0, (y1 / img_h) * 100.0))
            w_pct = max(4.0, min(100.0 - x_pct, ((x2 - x1) / img_w) * 100.0))
            h_pct = max(4.0, min(100.0 - y_pct, ((y2 - y1) / img_h) * 100.0))
            if w_pct > 42 or h_pct > 52:
                # Focus tightly on the head region (upper-center of animal box)
                head_w = max(14.0, w_pct * 0.52)
                head_h = max(14.0, h_pct * 0.44)
                x_pct = max(0.0, min(97.0, x_pct + (w_pct - head_w) * 0.5))
                y_pct = max(0.0, min(97.0, y_pct + h_pct * 0.03))
                w_pct = min(head_w, 100.0 - x_pct)
                h_pct = min(head_h, 100.0 - y_pct)
            lbl = str(top.get("class_name") or top.get("label") or expected_species).lower()
            species = "sheep" if "sheep" in lbl else "goat"
            return {
                "animal_visible": True,
                "species": species,
                "confidence": round(float(top.get("confidence", 0.85)), 3),
                "head_bbox": {"x": round(x_pct, 1), "y": round(y_pct, 1), "w": round(w_pct, 1), "h": round(h_pct, 1)},
                "source": "custom_yolo",
            }
    except Exception:
        pass

    if person_boxes:
        return {"animal_visible": False, "species": "unsupported", "head_bbox": None, "source": "person_guard"}

    # 3. Fallback to COCO YOLO11n for close-up webcam/phone livestock views (excluding cat and low-conf hits)
    best = None
    best_conf = 0.0
    for cls_name, conf, xyxyn in coco_boxes:
        if cls_name in animal_classes and conf >= 0.45 and conf > best_conf:
            best_conf = conf
            best = (cls_name, conf, xyxyn)

    if not best:
        return {"animal_visible": False, "species": "unknown", "head_bbox": None, "source": "coco_yolo11n"}

    cls_name, conf, xyxyn = best
    x1, y1, x2, y2 = [float(v) * 100.0 for v in xyxyn]
    w_pct = max(4.0, x2 - x1)
    h_pct = max(4.0, y2 - y1)
    x_pct = max(0.0, min(97.0, x1))
    y_pct = max(0.0, min(97.0, y1))

    if w_pct > 42 or h_pct > 52:
        head_w = max(14.0, w_pct * 0.52)
        head_h = max(14.0, h_pct * 0.44)
        x_pct = max(0.0, min(97.0, x_pct + (w_pct - head_w) * 0.5))
        y_pct = max(0.0, min(97.0, y_pct + h_pct * 0.03))
        w_pct = min(head_w, 100.0 - x_pct)
        h_pct = min(head_h, 100.0 - y_pct)

    species = "sheep" if cls_name == "sheep" else ("goat" if expected_species != "sheep" else "sheep")
    return {
        "animal_visible": True,
        "species": species,
        "confidence": round(conf, 3),
        "head_bbox": {"x": round(x_pct, 1), "y": round(y_pct, 1), "w": round(w_pct, 1), "h": round(h_pct, 1)},
        "source": "coco_yolo11n",
    }


@app.post("/api/v1/detect-closeup")
async def detect_closeup_animal_head(
    image: UploadFile = File(...),
    x_api_key: str | None = Header(default=None),
    expected_species: str = Query(default="goat"),
):
    """Detect goat/sheep head bounding box for live health screening (custom YOLO + COCO YOLO11n fallback)."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    raw = await image.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Empty image.")
    return await run_in_threadpool(_run_closeup_detection, raw, expected_species)


@app.post("/api/v1/vet/analyze-movement")
async def analyze_animal_movement_sequence(
    request: Request,
    x_api_key: str | None = Header(default=None),
):
    """Run real OpenCV camera-compensated multi-frame movement & behavior screening."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    from app.movement_analyzer import analyze_movement_sequence

    raw_frames = payload.get("frames") or []
    expected_species = payload.get("expected_species")
    return await run_in_threadpool(analyze_movement_sequence, raw_frames, expected_species)


# ── Animal Visual Re-Identification & Prototype Training ───────────────────────

def _decode_data_url_image(image_str: str):
    import base64
    from io import BytesIO
    from PIL import Image

    raw_str = str(image_str or "").strip()
    content_type: str | None = None
    if "," in raw_str and raw_str.lower().startswith("data:image/"):
        header, raw_str = raw_str.split(",", 1)
        mime_part = header[5:].split(";", 1)[0].strip().lower()
        content_type = "image/jpeg" if mime_part == "image/jpg" else mime_part

    raw_bytes = base64.b64decode(raw_str, validate=True)
    if not raw_bytes or len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ValueError("Invalid or oversized image payload.")

    if not content_type:
        with Image.open(BytesIO(raw_bytes)) as probe:
            fmt = (probe.format or "").upper()
        content_type = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}.get(fmt)

    return decode_image(raw_bytes, content_type)


@app.get("/api/v1/reid/status")
async def reid_gallery_status(
    owner_id: str = Query(default=""),
    x_api_key: str | None = Header(default=None),
):
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")
    if not owner_id.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="owner_id is required.")
    return await run_in_threadpool(get_owner_gallery_status, owner_id.strip())


@app.post("/api/v1/reid/enroll")
async def reid_enroll_animal(
    request: Request,
    x_api_key: str | None = Header(default=None),
):
    """Enroll an animal's profile photo or confirmed scan into the visual Re-ID prototype gallery."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    owner_id = str(payload.get("owner_id") or "").strip()
    animal_id = str(payload.get("animal_id") or "").strip()
    image_data = str(payload.get("image") or "").strip()
    species = payload.get("species")
    source = str(payload.get("source") or "profile_photo").strip()
    photo_tag = payload.get("photo_tag")
    if not owner_id or not animal_id or not image_data:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="owner_id, animal_id, and image are required.")

    try:
        img = await run_in_threadpool(_decode_data_url_image, image_data)
        return await run_in_threadpool(
            enroll_animal_image,
            owner_id,
            animal_id,
            img,
            species,
            source,
            photo_tag,
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))


@app.post("/api/v1/reid/identify")
async def reid_identify_animal(
    request: Request,
    x_api_key: str | None = Header(default=None),
):
    """Identify which enrolled farm animal appears in the frame."""
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid JSON payload.")

    owner_id = str(payload.get("owner_id") or "").strip()
    image_data = str(payload.get("image") or "").strip()
    expected_species = payload.get("expected_species")
    candidate_ids = payload.get("candidate_ids")
    if not owner_id or not image_data:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="owner_id and image are required.")

    try:
        img = await run_in_threadpool(_decode_data_url_image, image_data)
        return await run_in_threadpool(
            identify_animal_from_image,
            owner_id,
            img,
            expected_species,
            candidate_ids if isinstance(candidate_ids, list) else None,
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))


@app.post("/api/v1/reid/remove")
async def reid_remove_animal(
    request: Request,
    x_api_key: str | None = Header(default=None),
):
    try:
        verify_species_api_key(x_api_key)
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key.")
    except SpeciesModelUnavailable:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Species detector is not configured.")
    payload = await request.json()
    owner_id = str(payload.get("owner_id") or "").strip()
    animal_id = str(payload.get("animal_id") or "").strip()
    if not owner_id or not animal_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="owner_id and animal_id are required.")
    return await run_in_threadpool(remove_animal_from_gallery, owner_id, animal_id)


