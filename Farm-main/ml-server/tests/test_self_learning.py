"""Unit tests for the ML Server Autonomous Self-Learning Engine."""

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
from PIL import Image

from app import self_learning, species_detector


class TestSelfLearningEngine(unittest.TestCase):
    def test_dhash_and_hamming_distance(self):
        img1 = Image.new("RGB", (64, 64), color=(100, 100, 100))
        img2 = Image.new("RGB", (64, 64), color=(100, 100, 100))
        h1 = self_learning.compute_dhash(img1)
        h2 = self_learning.compute_dhash(img2)
        self.assertEqual(h1, h2)
        self.assertEqual(self_learning.hamming_distance(h1, h2), 0)

        # Distinct image
        img3 = Image.new("RGB", (64, 64), color=(0, 0, 0))
        for x in range(32):
            for y in range(64):
                img3.putpixel((x, y), (255, 255, 255))
        h3 = self_learning.compute_dhash(img3)
        self.assertGreater(self_learning.hamming_distance(h1, h3), 0)

    def test_laplacian_sharpness(self):
        # Uniform image has zero variance / sharpness
        flat = Image.new("RGB", (100, 100), color=(128, 128, 128))
        sharpness_flat = self_learning.compute_laplacian_sharpness(flat)
        self.assertEqual(sharpness_flat, 0.0)

        # High-frequency pattern has high variance
        pattern = np.zeros((100, 100, 3), dtype=np.uint8)
        pattern[::2, ::2] = 255
        sharp_img = Image.fromarray(pattern)
        sharpness_pattern = self_learning.compute_laplacian_sharpness(sharp_img)
        self.assertGreater(sharpness_pattern, 50.0)

    def test_ingest_sample_validation(self):
        # Empty detections
        img = Image.new("RGB", (320, 240), color=(100, 120, 90))
        res = self_learning.ingest_sample(img, [])
        self.assertEqual(res["status"], "rejected")
        self.assertEqual(res["reason"], "no_detections")

        # Too small image
        small = Image.new("RGB", (64, 48), color=(100, 120, 90))
        res = self_learning.ingest_sample(small, [{"class": "goat", "bbox": {"x1": 5, "y1": 5, "x2": 20, "y2": 20}}])
        self.assertEqual(res["status"], "rejected")
        self.assertEqual(res["reason"], "image_too_small")

    def test_ingest_sample_success(self):
        # Create a sharp image
        pattern = np.zeros((320, 240, 3), dtype=np.uint8)
        pattern[::2, ::2] = 200
        pattern[1::2, 1::2] = 50
        img = Image.fromarray(pattern)

        detections = [
            {"class": "goat", "confidence": 0.85, "bbox": {"x1": 20, "y1": 30, "x2": 100, "y2": 150}},
            {"class": "sheep", "confidence": 0.90, "bbox": {"x1": 110, "y1": 40, "x2": 180, "y2": 160}},
        ]

        # Use temporary directory for dataset during test
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = Path(tmp_dir)
            with patch.object(self_learning, "DATASET_ROOT", tmp_path), \
                 patch.object(self_learning, "TRAIN_IMAGES_DIR", tmp_path / "images" / "train"), \
                 patch.object(self_learning, "TRAIN_LABELS_DIR", tmp_path / "labels" / "train"), \
                 patch.object(self_learning, "VAL_IMAGES_DIR", tmp_path / "images" / "val"), \
                 patch.object(self_learning, "VAL_LABELS_DIR", tmp_path / "labels" / "val"), \
                 patch.object(self_learning, "MANIFEST_PATH", tmp_path / "manifest.jsonl"):

                self_learning._ensure_directories()
                res = self_learning.ingest_sample(img, detections, source="test")
                self.assertEqual(res["status"], "ingested")
                self.assertIn("sample_id", res)

                # Verify files were created
                sample_id = res["sample_id"]
                split = res["split"]
                img_dir = tmp_path / "images" / split
                lbl_dir = tmp_path / "labels" / split
                self.assertTrue((img_dir / f"{sample_id}.jpg").is_file())
                self.assertTrue((lbl_dir / f"{sample_id}.txt").is_file())

                # Verify YOLO label content
                label_content = (lbl_dir / f"{sample_id}.txt").read_text()
                lines = [l for l in label_content.splitlines() if l.strip()]
                self.assertEqual(len(lines), 2)
                # First line is goat (0), second is sheep (1)
                self.assertTrue(lines[0].startswith("0 "))
                self.assertTrue(lines[1].startswith("1 "))

    def test_reload_species_model(self):
        # Verify reload_species_model clears state and returns model or handles missing cleanly
        with patch.object(species_detector, "MODEL_PATH", Path("nonexistent_weights.pt")):
            with self.assertRaises(species_detector.SpeciesModelUnavailable):
                species_detector.reload_species_model()


if __name__ == "__main__":
    unittest.main()

