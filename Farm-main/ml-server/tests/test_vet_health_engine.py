import unittest
from app.vet_health_engine import (
    FrameObservation,
    analyze_temporal_symptom_consistency,
    calculate_veterinary_risk,
    compute_classification_metrics,
    create_leak_free_dataset_splits,
    ModelRegistry,
    VET_SYMPTOM_CATEGORIES,
)


class TestVetHealthEngine(unittest.TestCase):
    def test_symptom_categories_structure(self):
        """Ensure all 5 required veterinary categories and signs are present."""
        self.assertIn("eye", VET_SYMPTOM_CATEGORIES)
        self.assertIn("nose_mouth", VET_SYMPTOM_CATEGORIES)
        self.assertIn("skin_coat", VET_SYMPTOM_CATEGORIES)
        self.assertIn("body_posture", VET_SYMPTOM_CATEGORIES)
        self.assertIn("behavioral", VET_SYMPTOM_CATEGORIES)

        self.assertIn("eye_discharge", VET_SYMPTOM_CATEGORIES["eye"]["signs"])
        self.assertIn("nasal_discharge", VET_SYMPTOM_CATEGORIES["nose_mouth"]["signs"])
        self.assertIn("skin_lesions", VET_SYMPTOM_CATEGORIES["skin_coat"]["signs"])
        self.assertIn("limping", VET_SYMPTOM_CATEGORIES["body_posture"]["signs"])
        self.assertIn("reduced_activity", VET_SYMPTOM_CATEGORIES["behavioral"]["signs"])

    def test_multiple_frame_symptom_consistency(self):
        """Persistent symptoms across frames should be confirmed; isolated blurs are marked transient."""
        frames = [
            FrameObservation(frame_index=0, timestamp_sec=0.0, detected_signs=["eye_discharge", "glare_artifact"], confidence=0.9),
            FrameObservation(frame_index=1, timestamp_sec=0.5, detected_signs=["eye_discharge"], confidence=0.92),
            FrameObservation(frame_index=2, timestamp_sec=1.0, detected_signs=["eye_discharge"], confidence=0.88),
        ]
        result = analyze_temporal_symptom_consistency(frames, min_confirm_frames=2)
        self.assertIn("eye_discharge", result.confirmed_symptoms)
        self.assertIn("glare_artifact", result.transient_observations)
        self.assertIn(result.evidence_quality, ["high", "moderate"])
        self.assertTrue(result.consistency_score >= 0.5)

        # High consistency test: pure symptom across all frames
        pure_frames = [
            FrameObservation(frame_index=0, timestamp_sec=0.0, detected_signs=["eye_discharge"], confidence=0.9),
            FrameObservation(frame_index=1, timestamp_sec=0.5, detected_signs=["eye_discharge"], confidence=0.92),
            FrameObservation(frame_index=2, timestamp_sec=1.0, detected_signs=["eye_discharge"], confidence=0.88),
        ]
        pure_result = analyze_temporal_symptom_consistency(pure_frames, min_confirm_frames=2)
        self.assertEqual(pure_result.evidence_quality, "high")
        self.assertEqual(pure_result.consistency_score, 1.0)

    def test_poor_quality_and_blurry_video(self):
        """Blurry or low sharpness frames must not trigger false positive diagnoses."""
        blurry_frames = [
            FrameObservation(frame_index=0, timestamp_sec=0.0, detected_signs=["blurred_spot"], confidence=0.3, sharpness_score=10.0),
            FrameObservation(frame_index=1, timestamp_sec=0.5, detected_signs=["motion_blur"], confidence=0.2, sharpness_score=12.0),
        ]
        result = analyze_temporal_symptom_consistency(blurry_frames, min_sharpness=25.0)
        self.assertEqual(result.evidence_quality, "insufficient")
        self.assertEqual(len(result.confirmed_symptoms), 0)
        self.assertIn("Insufficient visual evidence", result.explanation)

    def test_goat_and_sheep_species_handling(self):
        """Handles both goat and sheep; rejects non-target species."""
        goat_risk = calculate_veterinary_risk(species="goat", symptoms=["limping"], evidence_quality="moderate")
        self.assertEqual(goat_risk["risk_level"], "HIGH RISK")

        sheep_risk = calculate_veterinary_risk(species="sheep", symptoms=[], evidence_quality="high")
        self.assertEqual(sheep_risk["risk_level"], "NORMAL")

        cow_risk = calculate_veterinary_risk(species="cow", symptoms=[], evidence_quality="high")
        self.assertEqual(cow_risk["status"], "not_assessable")

    def test_health_risk_levels(self):
        """Evaluates NORMAL, LOW RISK, MODERATE RISK, HIGH RISK, and EMERGENCY levels correctly."""
        # Normal
        normal = calculate_veterinary_risk("goat", [], "high")
        self.assertEqual(normal["risk_level"], "NORMAL")
        self.assertEqual(normal["vet_recommended"], "monitoring_only")

        # Moderate risk (1-2 general symptoms)
        mod = calculate_veterinary_risk("goat", ["minor_eye_discharge"], "moderate")
        self.assertEqual(mod["risk_level"], "MODERATE RISK")

        # High risk (severe symptom such as mouth lesions or limping)
        high = calculate_veterinary_risk("goat", ["mouth_lesions"], "high")
        self.assertEqual(high["risk_level"], "HIGH RISK")
        self.assertEqual(high["vet_recommended"], "yes")

        # Emergency (recumbent / difficulty standing or trauma)
        emer = calculate_veterinary_risk("goat", ["difficulty_standing"], "high", has_emergency_signs=True)
        self.assertEqual(emer["risk_level"], "EMERGENCY")
        self.assertEqual(emer["vet_recommended"], "urgent")

    def test_dataset_split_leakage_prevention(self):
        """Verifies train, val, and test splits never share animal IDs."""
        samples = [
            {"id": "s1", "animal_id": "goat-1", "symptom": "eye_discharge"},
            {"id": "s2", "animal_id": "goat-1", "symptom": "eye_discharge"},
            {"id": "s3", "animal_id": "goat-2", "symptom": "skin_lesion"},
            {"id": "s4", "animal_id": "goat-3", "symptom": "normal"},
            {"id": "s5", "animal_id": "goat-4", "symptom": "normal"},
            {"id": "s6", "animal_id": "goat-5", "symptom": "nasal_discharge"},
        ]
        split = create_leak_free_dataset_splits(samples, train_ratio=0.5, val_ratio=0.25, test_ratio=0.25)
        train_animals = {s["animal_id"] for s in split.train}
        val_animals = {s["animal_id"] for s in split.val}
        test_animals = {s["animal_id"] for s in split.test}

        self.assertFalse(train_animals & val_animals, "Data leakage between train and val!")
        self.assertFalse(train_animals & test_animals, "Data leakage between train and test!")
        self.assertFalse(val_animals & test_animals, "Data leakage between val and test!")

    def test_model_evaluation_metrics_and_imbalance(self):
        """Calculates precision, recall, F1, and detects class imbalance."""
        classes = ["eye", "skin", "normal"]
        y_true = ["eye", "eye", "skin", "skin", "normal", "normal", "normal", "normal", "normal", "normal"]
        y_pred = ["eye", "normal", "skin", "skin", "normal", "normal", "normal", "normal", "normal", "normal"]

        metrics = compute_classification_metrics(y_true, y_pred, classes)
        self.assertIn("overall_accuracy", metrics)
        self.assertIn("macro_f1", metrics)
        self.assertIn("per_class", metrics)
        self.assertTrue(metrics["overall_accuracy"] >= 0.8)
        self.assertEqual(metrics["per_class"]["skin"]["f1"], 1.0)

    def test_model_registry_quality_gate_and_rollback(self):
        """Prevents lower-performing models from deploying, allows rollback to previous model."""
        registry = ModelRegistry()
        initial_version = registry.active_version

        # Candidate with lower F1 than baseline (0.892) should fail promotion
        failed_promo = registry.promote_candidate("bad-candidate-v2.0", f1_score=0.750)
        self.assertFalse(failed_promo)
        self.assertEqual(registry.active_version, initial_version)

        # Candidate with higher F1 passes promotion
        promoted = registry.promote_candidate("good-candidate-v2.0", f1_score=0.925)
        self.assertTrue(promoted)
        self.assertEqual(registry.active_version, "good-candidate-v2.0")

        # Safe rollback to initial version
        rolled_back = registry.rollback()
        self.assertEqual(rolled_back, initial_version)
        self.assertEqual(registry.active_version, initial_version)


if __name__ == "__main__":
    unittest.main()
