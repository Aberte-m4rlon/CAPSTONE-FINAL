import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app import main, species_detector


class DiagnosticsApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_private_diagnostics_route_requires_the_server_api_key(self):
        with patch.dict(os.environ, {"SPECIES_API_KEY": "diagnostics-test-secret"}):
            denied = self.client.get("/api/v1/detect/diagnostics")
            allowed = self.client.get(
                "/api/v1/detect/diagnostics",
                headers={"X-API-Key": "diagnostics-test-secret"},
            )
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(allowed.status_code, 200)
        self.assertIn("diagnostics", allowed.json())
        self.assertIn("successful_inferences_total", allowed.json()["diagnostics"])

    def test_regular_health_does_not_include_aggregate_detector_metrics(self):
        with patch.object(species_detector, "_model", SimpleNamespace(names={0: "goat", 1: "sheep"})):
            response = self.client.get("/api/v1/detect/health")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("diagnostics", response.json())

    def test_frame_diagnostics_are_disabled_by_default(self):
        with patch.dict(os.environ, {"ML_DIAGNOSTICS_ENABLED": "0", "SPECIES_API_KEY": "diagnostics-test-secret"}):
            response = self.client.post(
                "/api/v1/detect?diagnostics=true",
                files={"image": ("frame.jpg", b"not-decoded", "image/jpeg")},
                headers={"X-API-Key": "diagnostics-test-secret"},
            )
        self.assertEqual(response.status_code, 404)

    def test_loopback_frame_diagnostics_request_raw_and_filtered_results(self):
        image = object()
        expected = {
            "success": True,
            "predictions": [],
            "developer_diagnostics": {"raw_detections": [], "rejected_detections": []},
        }
        with patch.dict(os.environ, {"ML_DIAGNOSTICS_ENABLED": "1", "SPECIES_API_KEY": "diagnostics-test-secret"}), \
             patch.object(main, "_developer_diagnostics_allowed", return_value=True), \
             patch.object(main, "decode_image", return_value=image), \
             patch.object(main, "detect_goat_sheep", return_value=expected) as detect:
            response = self.client.post(
                "/api/v1/detect?diagnostics=true",
                files={"image": ("frame.jpg", b"frame", "image/jpeg")},
                headers={"X-API-Key": "diagnostics-test-secret"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertIn("developer_diagnostics", response.json())
        detect.assert_called_once_with(image, include_debug=True)


if __name__ == "__main__":
    unittest.main()
