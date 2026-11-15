"""AlpasFarm AI Veterinary Health Engine.

Provides veterinary symptom categorization, multi-frame temporal consistency analysis,
health risk assessment, dataset integrity verification (preventing leakage), and
controlled model evaluation with rollback support.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("ml-server.vet_health")

# ── 1. SYMPTOM CATEGORIES & OBSERVABLE SIGNS ──────────────────────────────────
VET_SYMPTOM_CATEGORIES = {
    "eye": {
        "label": "Mata (Eye Symptoms)",
        "signs": [
            "eye_discharge",
            "redness",
            "swelling",
            "cloudiness",
            "excessive_tearing",
            "partially_closed_eyes",
            "visible_irritation",
        ],
    },
    "nose_mouth": {
        "label": "Ilong at Bibig (Nose and Mouth)",
        "signs": [
            "nasal_discharge",
            "excessive_salivation",
            "mouth_lesions",
            "visible_swelling",
            "abnormal_mouth_appearance",
        ],
    },
    "skin_coat": {
        "label": "Balat at Balahibo (Skin and Coat)",
        "signs": [
            "hair_loss",
            "skin_lesions",
            "wounds",
            "scabs",
            "visible_parasites",
            "unusual_skin_discoloration",
            "swelling",
        ],
    },
    "body_posture": {
        "label": "Katawan at Tindig (Body Condition and Posture)",
        "signs": [
            "abnormal_posture",
            "visible_weakness",
            "unusual_body_condition",
            "limping",
            "difficulty_standing",
            "abnormal_gait",
            "unusual_movement",
        ],
    },
    "behavioral": {
        "label": "Kilos at Pag-uugali (Behavioral Observations)",
        "signs": [
            "reduced_activity",
            "isolation",
            "repeated_abnormal_movements",
            "unusual_head_posture",
            "difficulty_moving",
        ],
    },
}

VALID_SPECIES = {"goat", "sheep"}
VALID_RISK_LEVELS = {"NORMAL", "LOW RISK", "MODERATE RISK", "HIGH RISK", "EMERGENCY"}


@dataclass
class FrameObservation:
    frame_index: int
    timestamp_sec: float
    detected_signs: List[str]
    confidence: float
    sharpness_score: float = 80.0
    is_clear: bool = True


@dataclass
class TemporalAnalysisResult:
    confirmed_symptoms: List[str]
    transient_observations: List[str]
    consistency_score: float
    evidence_quality: str
    timeline: List[Dict[str, Any]]
    explanation: str


# ── 2. TEMPORAL MULTI-FRAME OBSERVATION ANALYSIS ─────────────────────────────
def analyze_temporal_symptom_consistency(
    observations: List[FrameObservation],
    min_confirm_frames: int = 2,
    min_sharpness: float = 25.0,
) -> TemporalAnalysisResult:
    """Analyze observable signs across sequential video frames.
    
    Distinguishes sustained symptoms from single-frame motion blur or lighting glitches.
    """
    if not observations:
        return TemporalAnalysisResult(
            confirmed_symptoms=[],
            transient_observations=[],
            consistency_score=0.0,
            evidence_quality="insufficient",
            timeline=[],
            explanation="Walang natanggap na frames para sa pagsusuri.",
        )

    # Filter out blurry or corrupted frames
    valid_frames = [f for f in observations if f.sharpness_score >= min_sharpness and f.is_clear]
    if len(valid_frames) < 1:
        return TemporalAnalysisResult(
            confirmed_symptoms=[],
            transient_observations=[],
            consistency_score=0.0,
            evidence_quality="insufficient",
            timeline=[],
            explanation="Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.",
        )

    # Tally sign appearances across valid frames
    sign_counts: Dict[str, int] = {}
    sign_first_seen: Dict[str, float] = {}
    sign_last_seen: Dict[str, float] = {}

    timeline: List[Dict[str, Any]] = []

    for frame in valid_frames:
        frame_signs = set(frame.detected_signs)
        mins = int(frame.timestamp_sec // 60)
        secs = int(frame.timestamp_sec % 60)
        time_label = f"{mins:02d}:{secs:02d}"

        timeline.append({
            "frame_index": frame.frame_index,
            "timestamp_sec": frame.timestamp_sec,
            "timestamp_label": time_label,
            "signs": list(frame_signs),
            "confidence": frame.confidence,
            "sharpness": frame.sharpness_score,
        })

        for sign in frame_signs:
            sign_counts[sign] = sign_counts.get(sign, 0) + 1
            if sign not in sign_first_seen:
                sign_first_seen[sign] = frame.timestamp_sec
            sign_last_seen[sign] = frame.timestamp_sec

    confirmed: List[str] = []
    transient: List[str] = []

    # If single frame scan, require presence in that frame
    threshold = min_confirm_frames if len(valid_frames) >= 2 else 1

    for sign, count in sign_counts.items():
        if count >= threshold:
            confirmed.append(sign)
        else:
            transient.append(sign)

    total_signs = len(sign_counts)
    consistency_score = len(confirmed) / max(total_signs, 1) if total_signs > 0 else 1.0

    if len(valid_frames) >= 3 and consistency_score >= 0.8:
        quality = "high"
    elif len(valid_frames) >= 2 or (len(valid_frames) == 1 and consistency_score > 0):
        quality = "moderate"
    else:
        quality = "limited"

    if confirmed:
        expl = (
            f"Nakumpirma ang {len(confirmed)} kapansin-pansing senyales sa "
            f"{len(valid_frames)} nasuring frames ng video (consistency: {consistency_score:.0%})."
        )
    else:
        expl = f"Maayos ang nakikitang itsura; walang nakitang paulit-ulit na abnormal na senyales sa {len(valid_frames)} frames."

    return TemporalAnalysisResult(
        confirmed_symptoms=confirmed,
        transient_observations=transient,
        consistency_score=round(consistency_score, 3),
        evidence_quality=quality,
        timeline=timeline,
        explanation=expl,
    )


# ── 3. CLINICAL RISK ASSESSMENT ENGINE ─────────────────────────────────────────
def calculate_veterinary_risk(
    species: str,
    symptoms: List[str],
    evidence_quality: str,
    has_emergency_signs: bool = False,
) -> Dict[str, Any]:
    """Compute evidence-based health risk level and recommended next steps."""
    if species not in VALID_SPECIES:
        return {
            "risk_level": "NORMAL",
            "status": "not_assessable",
            "message": "Kambing o Tupa lamang ang sinusuportahan ng sistemang ito.",
            "vet_recommended": "no",
        }

    if evidence_quality == "insufficient":
        return {
            "risk_level": "NORMAL",
            "status": "not_assessable",
            "message": "Insufficient visual evidence. Please capture another scan with better lighting and a clearer view.",
            "vet_recommended": "no",
        }

    if has_emergency_signs or any(s in symptoms for s in ["difficulty_standing", "unable_to_stand", "severe_bleeding"]):
        return {
            "risk_level": "EMERGENCY",
            "status": "attention",
            "message": "EMERGENCY: May matinding senyales na nangangailangan ng agarang lunas ng lisensyadong beterinaryo.",
            "vet_recommended": "urgent",
            "follow_up_days": 0,
        }

    high_risk_indicators = {"mouth_lesions", "limping", "abnormal_posture", "severe_weakness"}
    present_high = [s for s in symptoms if s in high_risk_indicators]

    if len(present_high) >= 1 or len(symptoms) >= 3:
        return {
            "risk_level": "HIGH RISK",
            "status": "attention",
            "message": "HIGH RISK: May kapansin-pansing senyales na dapat masuri agad ng beterinaryo upang maiwasan ang paglala.",
            "vet_recommended": "yes",
            "follow_up_days": 1,
        }

    if len(symptoms) in (1, 2):
        return {
            "risk_level": "MODERATE RISK",
            "status": "watch",
            "message": "MODERATE RISK: May nakitang mga senyales na kailangang bantayan at i-isolate kung kinakailangan.",
            "vet_recommended": "yes",
            "follow_up_days": 2,
        }

    return {
        "risk_level": "NORMAL",
        "status": "healthy",
        "message": "NORMAL: Walang nakikitang abnormal na senyales sa alaga.",
        "vet_recommended": "monitoring_only",
        "follow_up_days": 7,
    }


# ── 4. DATASET MANAGEMENT & LEAKAGE PREVENTION ────────────────────────────────
@dataclass
class DatasetSplit:
    train: List[Dict[str, Any]]
    val: List[Dict[str, Any]]
    test: List[Dict[str, Any]]


def create_leak_free_dataset_splits(
    samples: List[Dict[str, Any]],
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
) -> DatasetSplit:
    """Split samples ensuring that samples from the same animal or session never leak between splits."""
    if not samples:
        return DatasetSplit(train=[], val=[], test=[])

    # Group by animal_id to prevent intra-animal data leakage
    animal_groups: Dict[str, List[Dict[str, Any]]] = {}
    for sample in samples:
        key = str(sample.get("animal_id") or sample.get("id"))
        animal_groups.setdefault(key, []).append(sample)

    keys = sorted(animal_groups.keys())
    total_animals = len(keys)

    n_train = max(1, int(total_animals * train_ratio))
    n_val = max(1, int(total_animals * val_ratio)) if total_animals >= 3 else 0

    train_keys = set(keys[:n_train])
    val_keys = set(keys[n_train:n_train + n_val])
    test_keys = set(keys[n_train + n_val:])

    train_samples: List[Dict[str, Any]] = []
    val_samples: List[Dict[str, Any]] = []
    test_samples: List[Dict[str, Any]] = []

    for k in keys:
        group = animal_groups[k]
        if k in train_keys:
            train_samples.extend(group)
        elif k in val_keys:
            val_samples.extend(group)
        else:
            test_samples.extend(group)

    # Verify zero intersection between animal groups
    assert not (train_keys & val_keys), "Data leakage detected between train and val splits!"
    assert not (train_keys & test_keys), "Data leakage detected between train and test splits!"
    assert not (val_keys & test_keys), "Data leakage detected between val and test splits!"

    return DatasetSplit(train=train_samples, val=val_samples, test=test_samples)


def compute_classification_metrics(
    y_true: List[str],
    y_pred: List[str],
    classes: List[str],
) -> Dict[str, Any]:
    """Compute precision, recall, and F1-score per-class and macro averaged."""
    if not y_true or len(y_true) != len(y_pred):
        return {"error": "Invalid inputs for metric computation"}

    per_class: Dict[str, Dict[str, float]] = {}
    macro_precisions: List[float] = []
    macro_recalls: List[float] = []
    macro_f1s: List[float] = []

    for cls in classes:
        tp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == cls and yp == cls)
        fp = sum(1 for yt, yp in zip(y_true, y_pred) if yt != cls and yp == cls)
        fn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == cls and yp != cls)
        support = sum(1 for yt in y_true if yt == cls)

        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec) / (prec + rec) if (prec + rec) > 0 else 0.0

        per_class[cls] = {
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
            "support": support,
        }

        if support > 0:
            macro_precisions.append(prec)
            macro_recalls.append(rec)
            macro_f1s.append(f1)

    overall_acc = sum(1 for yt, yp in zip(y_true, y_pred) if yt == yp) / len(y_true)

    # Check class imbalance
    total_samples = len(y_true)
    class_proportions = {cls: per_class[cls]["support"] / total_samples for cls in classes}
    imbalance_warning = any(prop < 0.10 for prop in class_proportions.values() if total_samples >= 20)

    return {
        "overall_accuracy": round(overall_acc, 4),
        "macro_precision": round(sum(macro_precisions) / max(len(macro_precisions), 1), 4),
        "macro_recall": round(sum(macro_recalls) / max(len(macro_recalls), 1), 4),
        "macro_f1": round(sum(macro_f1s) / max(len(macro_f1s), 1), 4),
        "per_class": per_class,
        "class_imbalance_detected": imbalance_warning,
    }


# ── 5. MODEL REGISTRY & ROLLBACK SUPPORT ──────────────────────────────────────
class ModelRegistry:
    def __init__(self) -> None:
        self.active_version = "vet-vision-v1.0"
        self.history: List[Dict[str, Any]] = [
            {
                "version": "vet-vision-v1.0",
                "deployed_at": "2026-11-01T00:00:00Z",
                "macro_f1": 0.892,
                "status": "deployed",
            }
        ]

    def promote_candidate(self, version: str, f1_score: float) -> bool:
        # Quality gate: cannot deploy if F1 is lower than baseline
        baseline = self.history[-1]["macro_f1"]
        if f1_score < baseline:
            logger.warning("Promotion rejected: Candidate F1 (%.3f) is below active baseline (%.3f)", f1_score, baseline)
            return False

        for h in self.history:
            if h["status"] == "deployed":
                h["status"] = "superseded"

        self.history.append({
            "version": version,
            "deployed_at": datetime.now(timezone.utc).isoformat(),
            "macro_f1": f1_score,
            "status": "deployed",
        })
        self.active_version = version
        logger.info("Promoted %s to active production model.", version)
        return True

    def rollback(self) -> Optional[str]:
        if len(self.history) < 2:
            return None
        # Mark current rolled back
        self.history[-1]["status"] = "rolled_back"
        # Reactivate previous
        prev = self.history[-2]
        prev["status"] = "deployed"
        self.active_version = prev["version"]
        logger.info("Rolled back to previous model version: %s", self.active_version)
        return self.active_version


vet_model_registry = ModelRegistry()
