"""Unit tests for the Camera Gateway Self-Learning Harvester."""

import unittest
import numpy as np
from self_learning_harvester import SelfLearningHarvester


class TestSelfLearningHarvester(unittest.TestCase):
    def setUp(self):
        # Initialize harvester with background worker disabled by passing enabled=False or mocking
        self.harvester = SelfLearningHarvester(
            ml_server_url="http://127.0.0.1:8000",
            api_key="test-key",
            min_track_observations=5,
            enabled=False,
        )

    def tearDown(self):
        self.harvester.close()

    def test_record_and_verified_crossing(self):
        # Enable harvester logic while keeping network loop inactive
        self.harvester.enabled = True

        # Create two test frames (one blurry, one sharp)
        blurry_frame = np.full((100, 100, 3), 120, dtype=np.uint8)
        sharp_frame = np.zeros((100, 100, 3), dtype=np.uint8)
        # Add high-contrast pattern for sharpness
        sharp_frame[::2, ::2] = 255

        bbox = {"x1": 10.0, "y1": 15.0, "x2": 45.0, "y2": 70.0}

        # Record blurry frame first
        self.harvester.record_track_frame("T-001", blurry_frame, bbox, "goat", 0.5)
        # Record sharp frame second
        self.harvester.record_track_frame("T-001", sharp_frame, bbox, "goat", 0.8)

        # Confirm crossing
        queued = self.harvester.on_verified_crossing("T-001", "goat", "entry")
        self.assertTrue(queued)

        # Queue should have 1 item
        self.assertEqual(self.harvester._queue.qsize(), 1)
        item = self.harvester._queue.get_nowait()
        frame, dets, source, meta = item

        self.assertEqual(source, "verified_crossing")
        self.assertEqual(meta["track_id"], "T-001")
        self.assertEqual(meta["direction"], "entry")
        self.assertEqual(dets[0]["class"], "goat")
        self.assertEqual(dets[0]["confidence"], 0.8)

        # Second trigger on same track should be ignored (no duplicates)
        second = self.harvester.on_verified_crossing("T-001", "goat", "entry")
        self.assertFalse(second)

    def test_stable_track_harvest(self):
        self.harvester.enabled = True
        frame = np.zeros((100, 100, 3), dtype=np.uint8)
        frame[::4, ::4] = 200
        bbox = {"x1": 20.0, "y1": 20.0, "x2": 60.0, "y2": 80.0}

        self.harvester.record_track_frame("T-002", frame, bbox, "sheep", 0.75)

        # If observations < min_track_observations (5), reject
        rejected = self.harvester.on_stable_track_completion("T-002", "sheep", total_observations=3)
        self.assertFalse(rejected)
        self.assertEqual(self.harvester._queue.qsize(), 0)

        # If observations >= 5, accept
        accepted = self.harvester.on_stable_track_completion("T-002", "sheep", total_observations=8)
        self.assertTrue(accepted)
        self.assertEqual(self.harvester._queue.qsize(), 1)

    def test_cleanup_track(self):
        self.harvester.enabled = True
        frame = np.ones((80, 80, 3), dtype=np.uint8) * 100
        bbox = (10, 10, 30, 30)

        self.harvester.record_track_frame("T-003", frame, bbox, "goat", 0.6)
        self.assertIn("T-003", self.harvester._track_best_frames)

        self.harvester.cleanup_track("T-003")
        self.assertNotIn("T-003", self.harvester._track_best_frames)


if __name__ == "__main__":
    unittest.main()

