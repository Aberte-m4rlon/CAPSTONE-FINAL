"""Active Self-Learning Harvester for Camera Gateway.

Monitors verified gate crossing events and high-consensus animal tracks,
selects the highest-clarity frame from the track's trajectory, and
asynchronously uploads the sample to the ML Server's self-learning engine.
"""

from __future__ import annotations

import collections
import io
import json
import logging
import os
import queue
import threading
import time
from typing import Any

import cv2
import numpy as np
import requests

logger = logging.getLogger("camera-gateway.self_learning_harvester")


class SelfLearningHarvester:
    """Asynchronous, non-blocking live training sample harvester."""

    def __init__(
        self,
        ml_server_url: str | None = None,
        api_key: str = "",
        min_track_observations: int = 10,
        max_queue_size: int = 64,
        enabled: bool = True,
    ) -> None:
        self.enabled = enabled and (
            os.getenv("SELF_LEARNING_HARVESTER_ENABLED", "true").strip().lower() in {"1", "true", "yes", "on"}
        )
        base_url = (ml_server_url or os.getenv("SPECIES_DETECTOR_URL", "http://127.0.0.1:8000")).rstrip("/")
        # If url ends with /api/v1/detect, strip to base
        if base_url.endswith("/api/v1/detect"):
            base_url = base_url[:-len("/api/v1/detect")]
        self.ingest_url = f"{base_url}/api/v1/self-learning/ingest"
        self.api_key = api_key or os.getenv("SPECIES_DETECTOR_API_KEY", "")
        self.min_track_observations = min_track_observations

        self._queue: queue.Queue[tuple[np.ndarray, list[dict[str, Any]], str, dict[str, Any]]] = queue.Queue(
            maxsize=max_queue_size
        )
        self._harvested_tracks: collections.deque[str] = collections.deque(maxlen=1000)
        self._track_best_frames: dict[str, tuple[float, np.ndarray, dict[str, Any]]] = {}
        self._lock = threading.Lock()
        self._running = True

        if self.enabled:
            self._worker_thread = threading.Thread(
                target=self._upload_worker_loop,
                daemon=True,
                name="self-learning-harvester",
            )
            self._worker_thread.start()
            logger.info("SelfLearningHarvester initialized (ingest URL: %s).", self.ingest_url)
        else:
            logger.info("SelfLearningHarvester is disabled.")

    def record_track_frame(
        self,
        track_id: str | int,
        frame: np.ndarray,
        bbox: dict[str, float] | tuple[float, float, float, float],
        species: str,
        confidence: float,
    ) -> None:
        """Evaluate and retain the sharpest frame observed for an ongoing track."""
        if not self.enabled or frame is None or frame.size == 0:
            return

        tid = str(track_id)
        with self._lock:
            if tid in self._harvested_tracks:
                return

        # Measure sharpness
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())

        # Normalize bbox format
        if isinstance(bbox, (list, tuple)):
            norm_bbox = {"x1": bbox[0], "y1": bbox[1], "x2": bbox[2], "y2": bbox[3]}
        else:
            norm_bbox = bbox

        detection = {
            "class": species,
            "confidence": round(confidence, 4),
            "bbox": norm_bbox,
        }

        # Quality score combines sharpness and confidence
        score = sharpness * (confidence ** 0.5)

        with self._lock:
            current = self._track_best_frames.get(tid)
            if current is None or score > current[0]:
                self._track_best_frames[tid] = (score, frame.copy(), detection)

    def on_verified_crossing(
        self,
        track_id: str | int,
        species: str,
        direction: str,
        track_history_length: int = 15,
    ) -> bool:
        """Trigger harvest when an animal completes a verified gate crossing."""
        if not self.enabled:
            return False

        tid = str(track_id)
        with self._lock:
            if tid in self._harvested_tracks:
                return False
            best = self._track_best_frames.pop(tid, None)
            self._harvested_tracks.append(tid)

        if best is None:
            return False

        _, frame, detection = best
        # Ensure species reflects the final consensus
        detection["class"] = species

        metadata = {
            "track_id": tid,
            "direction": direction,
            "history_length": track_history_length,
            "event": "verified_crossing",
        }

        try:
            self._queue.put_nowait((frame, [detection], "verified_crossing", metadata))
            logger.info("Harvested verified crossing track %s (%s, %s).", tid, species, direction)
            return True
        except queue.Full:
            logger.warning("Harvester queue full; dropped sample for track %s.", tid)
            return False

    def on_stable_track_completion(
        self,
        track_id: str | int,
        species: str,
        total_observations: int,
    ) -> bool:
        """Trigger harvest when an animal track completes without crossing but was highly stable."""
        if not self.enabled or total_observations < self.min_track_observations:
            return False

        tid = str(track_id)
        with self._lock:
            if tid in self._harvested_tracks:
                return False
            best = self._track_best_frames.pop(tid, None)
            self._harvested_tracks.append(tid)

        if best is None:
            return False

        _, frame, detection = best
        detection["class"] = species
        metadata = {
            "track_id": tid,
            "total_observations": total_observations,
            "event": "stable_walkway_track",
        }

        try:
            self._queue.put_nowait((frame, [detection], "stable_track", metadata))
            logger.info("Harvested stable track %s (%s, %d obs).", tid, species, total_observations)
            return True
        except queue.Full:
            return False

    def cleanup_track(self, track_id: str | int) -> None:
        """Drop unharvested buffer if a track is discarded."""
        with self._lock:
            self._track_best_frames.pop(str(track_id), None)

    def _upload_worker_loop(self) -> None:
        """Background daemon sending harvested samples to ML server."""
        session = requests.Session()
        headers = {}
        if self.api_key:
            headers["x-api-key"] = self.api_key

        while self._running:
            try:
                item = self._queue.get(timeout=1.0)
            except queue.Empty:
                continue

            frame, detections, source, metadata = item
            try:
                success, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
                if not success:
                    continue

                files = {"image": ("sample.jpg", encoded.tobytes(), "image/jpeg")}
                params = {
                    "annotations": json.dumps(detections),
                    "source": source,
                }
                resp = session.post(
                    self.ingest_url,
                    files=files,
                    params=params,
                    headers=headers,
                    timeout=8.0,
                )
                if resp.status_code == 200:
                    logger.debug("Successfully ingested self-learning sample: %s", resp.json())
                else:
                    logger.warning("Failed to ingest sample: %d %s", resp.status_code, resp.text)
            except Exception as err:
                logger.warning("Harvester upload error: %s", err)
            finally:
                self._queue.task_done()

    def close(self) -> None:
        self._running = False

