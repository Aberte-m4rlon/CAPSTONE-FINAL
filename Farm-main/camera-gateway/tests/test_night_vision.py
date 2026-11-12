"""Tests for Tapo C320WS Night Vision & Low-Light Enhancement."""

import unittest
import numpy as np
import cv2

from night_vision import (
    detect_night_mode,
    enhance_night_frame,
    enhance_night_grayscale,
)
from inference import LocalCameraCounter, OpenCVMotionConfig


class NightVisionTests(unittest.TestCase):
    def test_detect_night_mode_color_daylight(self):
        # Daylight image with rich green grass and blue sky
        color_frame = np.zeros((240, 320, 3), dtype=np.uint8)
        color_frame[:, :] = (35, 160, 50)  # BGR green grass
        is_night, lum, sat = detect_night_mode(color_frame)
        self.assertFalse(is_night)
        self.assertGreater(sat, 18.0)
        self.assertGreater(lum, 80.0)

    def test_detect_night_mode_ir_monochrome(self):
        # Infrared night vision frame (B == G == R, saturation = 0)
        ir_frame = np.full((240, 320, 3), 110, dtype=np.uint8)
        is_night, lum, sat = detect_night_mode(ir_frame)
        self.assertTrue(is_night)
        self.assertAlmostEqual(sat, 0.0, places=1)
        self.assertAlmostEqual(lum, 110.0, places=1)

    def test_detect_night_mode_dim_low_light(self):
        # Dim low-light barn scene (mean brightness < 80)
        dim_frame = np.full((240, 320, 3), 45, dtype=np.uint8)
        is_night, lum, sat = detect_night_mode(dim_frame)
        self.assertTrue(is_night)
        self.assertLessEqual(lum, 80.0)

    def test_detect_night_mode_grayscale(self):
        # 1-channel grayscale input
        gray_frame = np.full((240, 320), 100, dtype=np.uint8)
        is_night, lum, sat = detect_night_mode(gray_frame)
        self.assertTrue(is_night)
        self.assertEqual(sat, 0.0)

    def test_detect_night_mode_empty_or_none(self):
        is_night, lum, sat = detect_night_mode(None)
        self.assertFalse(is_night)
        is_night, lum, sat = detect_night_mode(np.zeros((0, 0), dtype=np.uint8))
        self.assertFalse(is_night)

    def test_enhance_night_frame_bgr_contrast(self):
        # Low contrast IR frame with subtle object in center
        frame = np.full((120, 160, 3), 50, dtype=np.uint8)
        cv2.circle(frame, (80, 60), 30, (75, 75, 75), -1)
        raw_std = float(np.std(frame))

        enhanced = enhance_night_frame(frame, clip_limit=2.5)
        self.assertEqual(enhanced.shape, frame.shape)
        enh_std = float(np.std(enhanced))
        # CLAHE increases dynamic range and standard deviation of pixel intensities
        self.assertGreater(enh_std, raw_std)

    def test_enhance_night_grayscale(self):
        gray = np.full((100, 100), 40, dtype=np.uint8)
        cv2.rectangle(gray, (20, 20), (80, 80), 60, -1)
        raw_std = float(np.std(gray))

        enhanced = enhance_night_grayscale(gray, clip_limit=2.5)
        self.assertEqual(enhanced.shape, gray.shape)
        enh_std = float(np.std(enhanced))
        self.assertGreater(enh_std, raw_std)

    def test_optical_flow_tracking_in_night_mode(self):
        from unittest.mock import patch
        import inference
        detector = LocalCameraCounter(
            motion_config=OpenCVMotionConfig.from_env(),
            hybrid_mode=True,
        )
        detector.line_y = 100.0

        # Low-contrast IR night scene with simulated animal
        frame1 = np.full((200, 300, 3), 40, dtype=np.uint8)
        cv2.rectangle(frame1, (100, 50), (160, 120), (70, 70, 70), -1)

        detection = {
            "class": "goat",
            "confidence": 0.85,
            "bbox": {"x1": 100, "y1": 50, "x2": 160, "y2": 120},
        }

        with patch.object(inference, "monotonic", side_effect=(1.0, 2.0, 2.1)):
            # Frame 1: Initial detector hit
            detector.process(frame1, species_detections=[detection], detector_timestamp=1.0)
            # Frame 2: Confirmed track
            res2 = detector.process(frame1, species_detections=[detection], detector_timestamp=2.0)
            pred1 = res2.get("predictions", [])
            self.assertGreater(len(pred1), 0)
            self.assertTrue(detector._last_motion_diagnostics.get("night_mode"))

            # Frame 3: Animal moves, optical flow tracks it in night mode without fresh detector hit
            frame2 = np.full((200, 300, 3), 40, dtype=np.uint8)
            cv2.rectangle(frame2, (100, 56), (160, 126), (70, 70, 70), -1)
            with patch.object(detector, "_optical_flow_boxes", return_value=[(pred1[0]["tracking_id"], (100.0, 56.0, 160.0, 126.0))]):
                res3 = detector.process(frame2, species_detections=None)
                pred2 = res3.get("predictions", [])
                self.assertGreater(len(pred2), 0)
                self.assertEqual(pred1[0]["tracking_id"], pred2[0]["tracking_id"])

    def test_ir_cut_filter_transition_guard(self):
        detector = LocalCameraCounter(
            motion_config=OpenCVMotionConfig.from_env(),
            hybrid_mode=True,
        )
        # Frame 1: Dim night frame
        f1 = np.full((200, 300, 3), 30, dtype=np.uint8)
        detector.process(f1, frame_timestamp=1.0)

        # Frame 2: IR spotlight or IR cut switch (huge global brightness step)
        f2 = np.full((200, 300, 3), 160, dtype=np.uint8)
        res2 = detector.process(f2, frame_timestamp=1.1)

        # IR transition flag should be active and no spurious optical flow generated
        self.assertTrue(detector._last_motion_diagnostics.get("ir_transition", False))


if __name__ == "__main__":
    unittest.main()
