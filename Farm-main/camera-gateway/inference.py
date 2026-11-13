from __future__ import annotations

import json
import logging
import math
import os
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from time import monotonic, perf_counter
from typing import Any

import cv2
import numpy as np

from crossing_outbox import CrossingOutbox
from event_tracker import GateCrossingTracker
from motion_tracker import Box, MotionObservation, MotionTrackerConfig, MotionUpdate, SignificantMotionTracker

try:
    from night_vision import detect_night_mode, enhance_night_grayscale
except ImportError:
    try:
        from .night_vision import detect_night_mode, enhance_night_grayscale
    except ImportError:
        detect_night_mode = None
        enhance_night_grayscale = None


RejectedRegion = tuple[int, int, int, int, str]
ROOT = Path(__file__).resolve().parent
logger = logging.getLogger("alpasfarm.camera_gateway")
log = logger

OUTBOX_PATH = Path(os.getenv("CAMERA_CROSSING_OUTBOX_PATH", str(ROOT / "state" / "camera-crossings-outbox.json"))).expanduser()
if not OUTBOX_PATH.is_absolute():
    OUTBOX_PATH = (ROOT / OUTBOX_PATH).resolve()


def _env_float(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    if not math.isfinite(value):
        return default
    return max(minimum, min(maximum, value))


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, value))


def _env_bool(name: str, default: bool) -> bool:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class OpenCVMotionConfig:
    """Single set of tunable settings for the pure OpenCV detector stage."""

    max_frame_edge: int = 960
    background_history: int = 240
    background_variance_threshold: float = 48.0
    shadow_threshold: float = 0.5
    shadow_value: int = 127
    background_learning_rate: float = 0.002
    warmup_frames: int = 6
    warmup_learning_rate: float = 0.2
    recovery_learning_rate: float = 0.35
    recovery_frames: int = 3
    frame_diff_threshold: int = 12
    frame_diff_history: int = 4
    frame_diff_min_hits: int = 2
    min_contour_area: int = 260
    max_contour_area: int = 180_000
    min_contour_width: int = 10
    min_contour_height: int = 10
    min_aspect_ratio: float = 0.15
    max_aspect_ratio: float = 4.2
    min_solidity: float = 0.25
    min_fill_ratio: float = 0.08
    global_light_delta: float = 14.0
    global_changed_pixel_ratio: float = 0.35
    scene_reference_learning_rate: float = 0.002
    local_light_diff_threshold: int = 12
    local_light_min_area_ratio: float = 0.08
    local_light_min_correlation: float = 0.45
    local_light_min_texture_std: float = 1.0
    camera_shift_threshold_px: float = 2.5
    camera_shift_min_response: float = 0.3
    camera_shift_sample_edge: int = 320
    camera_shift_min_tiles: int = 8
    camera_shift_tile_consistency_px: float = 1.5
    camera_shift_min_rows: int = 3
    camera_shift_min_columns: int = 3
    camera_shift_min_changed_ratio: float = 0.005
    flow_quality_level: float = 0.01
    flow_min_distance: float = 4.0
    flow_max_corners: int = 72
    flow_priority_max_corners: int = 120
    flow_block_size: int = 5
    flow_min_points: int = 4
    flow_max_lk_error: float = 45.0
    flow_forward_backward_px: float = 1.5
    flow_min_displacement_px: float = 0.5
    flow_min_consistency: float = 0.45
    flow_max_box_diagonal_ratio: float = 0.4
    template_interval_seconds: float = 0.2
    template_min_score: float = 0.86
    template_min_texture: float = 7.0
    template_min_background_delta: float = 8.0
    template_min_background_changed_ratio: float = 0.08

    def __post_init__(self) -> None:
        object.__setattr__(self, "max_contour_area", max(self.min_contour_area, self.max_contour_area))
        object.__setattr__(self, "max_aspect_ratio", max(self.min_aspect_ratio, self.max_aspect_ratio))
        object.__setattr__(self, "frame_diff_min_hits", min(self.frame_diff_history, self.frame_diff_min_hits))
        object.__setattr__(self, "flow_min_points", min(
            self.flow_min_points,
            self.flow_max_corners,
            self.flow_priority_max_corners,
        ))

    @classmethod
    def from_env(cls) -> "OpenCVMotionConfig":
        return cls(
            max_frame_edge=_env_int("CAMERA_GATEWAY_MAX_WIDTH", 960, 320, 1_280),
            background_history=_env_int("CAMERA_BACKGROUND_HISTORY", 240, 100, 2_000),
            background_variance_threshold=_env_float("CAMERA_BG_VARIANCE_THRESHOLD", 48.0, 12.0, 100.0),
            shadow_threshold=_env_float("CAMERA_BG_SHADOW_THRESHOLD", 0.5, 0.1, 0.9),
            shadow_value=_env_int("CAMERA_BG_SHADOW_VALUE", 127, 1, 254),
            background_learning_rate=_env_float("CAMERA_BACKGROUND_LEARNING_RATE", 0.002, 0.0001, 0.05),
            warmup_frames=_env_int("CAMERA_BACKGROUND_WARMUP_FRAMES", 6, 2, 60),
            warmup_learning_rate=_env_float("CAMERA_BACKGROUND_WARMUP_LEARNING_RATE", 0.2, 0.05, 0.8),
            recovery_learning_rate=_env_float("CAMERA_BACKGROUND_RECOVERY_LEARNING_RATE", 0.35, 0.1, 0.9),
            recovery_frames=_env_int("CAMERA_LIGHT_RECOVERY_FRAMES", 3, 1, 12),
            frame_diff_threshold=_env_int("CAMERA_FRAME_DIFF_THRESHOLD", 12, 5, 40),
            frame_diff_history=_env_int("CAMERA_FRAME_DIFF_HISTORY", 4, 2, 8),
            frame_diff_min_hits=_env_int("CAMERA_FRAME_DIFF_MIN_HITS", 2, 1, 8),
            min_contour_area=_env_int("CAMERA_MIN_CONTOUR_AREA", 260, 100, 100_000),
            max_contour_area=_env_int("CAMERA_MAX_CONTOUR_AREA", 180_000, 10_000, 500_000),
            min_contour_width=_env_int("CAMERA_MIN_CONTOUR_WIDTH", 10, 4, 200),
            min_contour_height=_env_int("CAMERA_MIN_CONTOUR_HEIGHT", 10, 4, 200),
            min_aspect_ratio=_env_float("CAMERA_MIN_CONTOUR_ASPECT", 0.15, 0.05, 1.0),
            max_aspect_ratio=_env_float("CAMERA_MAX_CONTOUR_ASPECT", 4.2, 1.0, 20.0),
            min_solidity=_env_float("CAMERA_MIN_CONTOUR_SOLIDITY", 0.25, 0.05, 0.95),
            min_fill_ratio=_env_float("CAMERA_MIN_CONTOUR_FILL", 0.08, 0.01, 0.8),
            global_light_delta=_env_float("CAMERA_GLOBAL_LIGHT_DELTA", 14.0, 5.0, 50.0),
            global_changed_pixel_ratio=_env_float("CAMERA_GLOBAL_CHANGED_PIXEL_RATIO", 0.35, 0.1, 0.9),
            scene_reference_learning_rate=_env_float("CAMERA_SCENE_REFERENCE_LEARNING_RATE", 0.002, 0.0001, 0.05),
            local_light_diff_threshold=_env_int("CAMERA_LOCAL_LIGHT_DIFF_THRESHOLD", 12, 4, 60),
            local_light_min_area_ratio=_env_float("CAMERA_LOCAL_LIGHT_MIN_AREA_RATIO", 0.08, 0.02, 0.3),
            local_light_min_correlation=_env_float("CAMERA_LOCAL_LIGHT_MIN_CORRELATION", 0.45, 0.2, 0.99),
            local_light_min_texture_std=_env_float("CAMERA_LOCAL_LIGHT_MIN_TEXTURE_STD", 1.0, 0.0, 30.0),
            camera_shift_threshold_px=_env_float("CAMERA_CAMERA_SHIFT_THRESHOLD_PX", 2.5, 0.5, 20.0),
            camera_shift_min_response=_env_float("CAMERA_CAMERA_SHIFT_MIN_RESPONSE", 0.3, 0.05, 0.95),
            camera_shift_sample_edge=_env_int("CAMERA_CAMERA_SHIFT_SAMPLE_EDGE", 320, 128, 640),
            camera_shift_min_tiles=_env_int("CAMERA_CAMERA_SHIFT_MIN_TILES", 8, 4, 16),
            camera_shift_tile_consistency_px=_env_float("CAMERA_CAMERA_SHIFT_TILE_CONSISTENCY_PX", 1.5, 0.25, 8.0),
            camera_shift_min_rows=_env_int("CAMERA_CAMERA_SHIFT_MIN_ROWS", 3, 2, 4),
            camera_shift_min_columns=_env_int("CAMERA_CAMERA_SHIFT_MIN_COLUMNS", 3, 2, 4),
            camera_shift_min_changed_ratio=_env_float("CAMERA_CAMERA_SHIFT_MIN_CHANGED_RATIO", 0.005, 0.001, 0.6),
            flow_quality_level=_env_float("CAMERA_FLOW_QUALITY_LEVEL", 0.01, 0.001, 0.2),
            flow_min_distance=_env_float("CAMERA_FLOW_MIN_DISTANCE", 4.0, 1.0, 20.0),
            flow_max_corners=_env_int("CAMERA_FLOW_MAX_CORNERS", 72, 16, 300),
            flow_priority_max_corners=_env_int("CAMERA_FLOW_PRIORITY_MAX_CORNERS", 120, 16, 500),
            flow_block_size=_env_int("CAMERA_FLOW_BLOCK_SIZE", 5, 3, 15),
            flow_min_points=_env_int("CAMERA_FLOW_MIN_POINTS", 4, 3, 20),
            flow_max_lk_error=_env_float("CAMERA_FLOW_MAX_LK_ERROR", 45.0, 5.0, 100.0),
            flow_forward_backward_px=_env_float("CAMERA_FLOW_FORWARD_BACKWARD_PX", 1.5, 0.25, 5.0),
            flow_min_displacement_px=_env_float("CAMERA_FLOW_MIN_DISPLACEMENT_PX", 0.5, 0.1, 10.0),
            flow_min_consistency=_env_float("CAMERA_FLOW_MIN_CONSISTENCY", 0.45, 0.05, 1.0),
            flow_max_box_diagonal_ratio=_env_float("CAMERA_FLOW_MAX_BOX_DIAGONAL_RATIO", 0.4, 0.1, 1.0),
            template_interval_seconds=_env_float("CAMERA_TRACK_TEMPLATE_INTERVAL_SECONDS", 0.2, 0.08, 1.0),
            template_min_score=_env_float("CAMERA_TRACK_TEMPLATE_MIN_SCORE", 0.86, 0.65, 0.99),
            template_min_texture=_env_float("CAMERA_TRACK_TEMPLATE_MIN_TEXTURE", 7.0, 2.0, 40.0),
            template_min_background_delta=_env_float("CAMERA_TRACK_TEMPLATE_MIN_BG_DELTA", 8.0, 1.0, 40.0),
            template_min_background_changed_ratio=_env_float(
                "CAMERA_TRACK_TEMPLATE_MIN_BG_CHANGED_RATIO", 0.08, 0.01, 0.8,
            ),
        )


class LocalCameraCounter:
    """Detect significant full-frame movement and queue confirmed line crossings."""

    def __init__(
        self,
        outbox_path: Path | None = None,
        *,
        hybrid_mode: bool = False,
        hybrid_excluded_regions: tuple[tuple[float, float, float, float], ...] | None = None,
        motion_config: OpenCVMotionConfig | None = None,
    ) -> None:
        self.line_y = 0.55
        self.entry_flow = "top-to-bottom"
        self.settings_ready = True
        self.config_revision = 0
        self.counting_session_id: str | None = None
        self.crossing_tracker = self._new_crossing_tracker()
        self.outbox = CrossingOutbox(outbox_path or OUTBOX_PATH)
        self.entries_total = 0
        self.exits_total = 0
        self.goat_entries_total = 0
        self.goat_exits_total = 0
        self.sheep_entries_total = 0
        self.sheep_exits_total = 0

        self.motion_config = motion_config or OpenCVMotionConfig.from_env()
        self._background = cv2.createBackgroundSubtractorMOG2(
            history=self.motion_config.background_history,
            varThreshold=self.motion_config.background_variance_threshold,
            detectShadows=True,
        )
        self._background.setShadowThreshold(self.motion_config.shadow_threshold)
        self._background.setShadowValue(self.motion_config.shadow_value)
        self._open_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        self._close_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        self._frame_diff_threshold = self.motion_config.frame_diff_threshold
        self._frame_diff_history: deque[np.ndarray] = deque(
            maxlen=self.motion_config.frame_diff_history,
        )
        self._frame_diff_min_hits = self.motion_config.frame_diff_min_hits
        self._min_contour_area = self.motion_config.min_contour_area
        self._max_contour_area = self.motion_config.max_contour_area
        self._warmup_frames = self.motion_config.warmup_frames
        self._global_light_delta = self.motion_config.global_light_delta
        self._global_changed_pixel_ratio = self.motion_config.global_changed_pixel_ratio
        self._motion_tracker = SignificantMotionTracker(MotionTrackerConfig.from_env())
        self._track_reset_gap_seconds = _env_float("CAMERA_TRACK_RESET_GAP_SECONDS", 15.0, 1.0, 60.0)
        self._background_lost_grace_seconds = _env_float(
            "CAMERA_BACKGROUND_LOST_GRACE_SECONDS", 5.0, 0.2, 30.0,
        )
        self._inside_tracking_ids: set[str] = set()
        self._inside_goat_ids: set[str] = set()
        self._inside_sheep_ids: set[str] = set()
        self._last_frame_timestamp: float | None = None
        self.hybrid_mode = bool(hybrid_mode)
        self._hybrid_excluded_regions = hybrid_excluded_regions or ()
        self._hybrid_max_detector_gap_seconds = _env_float(
            "CAMERA_HYBRID_MAX_DETECTOR_GAP_SECONDS", 45.0, 3.0, 120.0,
        )
        self._hybrid_single_hit_confidence = _env_float(
            "CAMERA_HYBRID_SINGLE_HIT_CONFIDENCE", 0.50, 0.30, 0.95,
        )
        self._hybrid_night_confidence = _env_float(
            "CAMERA_NIGHT_CONFIDENCE_THRESHOLD", 0.15, 0.10, 0.90,
        )
        self._night_enhance_enabled = os.getenv("CAMERA_NIGHT_ENHANCE_ENABLED", "true").strip().lower() in {"1", "true", "yes", "on"}
        self._is_night_mode = False
        self._night_luminance = 0.0
        self._night_saturation = 0.0
        self._frames_seen = 0
        self._previous_gray: np.ndarray | None = None
        self._previous_hsv: np.ndarray | None = None
        self._previous_shift_gray: np.ndarray | None = None
        self._camera_shift_window: np.ndarray | None = None
        self._camera_tile_windows: dict[tuple[int, int], np.ndarray] = {}
        self._scene_reference: np.ndarray | None = None
        self._lighting_suppress_frames = 0
        self._debug_enabled = os.getenv("CAMERA_GATEWAY_DEBUG", "").strip().lower() in {"1", "true", "yes", "on"}
        self._debug_dir = ROOT / "state" / "hybrid-debug"
        self._last_debug_write_at = 0.0
        self._last_debug_masks: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray] | None = None
        self._last_debug_rejected: list[RejectedRegion] = []
        self._last_motion_diagnostics: dict[str, Any] = {}
        self._track_templates: dict[str, np.ndarray] = {}
        self._last_template_match_at: dict[str, float] = {}

    def _reset_visual_state(self) -> None:
        """Forget visual associations after a camera stream discontinuity."""
        self._background = cv2.createBackgroundSubtractorMOG2(
            history=self.motion_config.background_history,
            varThreshold=self.motion_config.background_variance_threshold,
            detectShadows=True,
        )
        self._background.setShadowThreshold(self.motion_config.shadow_threshold)
        self._background.setShadowValue(self.motion_config.shadow_value)
        self._frame_diff_history.clear()
        self._previous_gray = None
        self._previous_hsv = None
        self._previous_shift_gray = None
        self._camera_shift_window = None
        self._camera_tile_windows.clear()
        self._scene_reference = None
        self._lighting_suppress_frames = 0
        self._frames_seen = 0
        self._motion_tracker = SignificantMotionTracker(self._motion_tracker.config)
        self.crossing_tracker = self._new_crossing_tracker()
        self._track_templates.clear()
        self._last_template_match_at.clear()
        self._last_debug_masks = None
        self._last_debug_rejected = []
        self._last_motion_diagnostics = {"visual_state_reset": "camera_frame_gap"}
        log.info("Camera view tracking/background reinitialized after a camera stream gap.")

    def _in_hybrid_static_background(self, box: Box, width: int, height: int) -> bool:
        if width <= 0 or height <= 0:
            return False
        center_x = (box[0] + box[2]) / (2.0 * width)
        center_y = (box[1] + box[3]) / (2.0 * height)
        return any(
            x1 <= center_x <= x2 and y1 <= center_y <= y2
            for x1, y1, x2, y2 in self._hybrid_excluded_regions
        )

    def _new_crossing_tracker(self) -> GateCrossingTracker:
        track_timeout = _env_float("CAMERA_TRACK_TIMEOUT_SECONDS", 20.0, 1.0, 60.0)
        return GateCrossingTracker(
            line_y=self.line_y,
            entry_flow=self.entry_flow,
            hysteresis=_env_float("CAMERA_CROSSING_HYSTERESIS", 0.005, 0.001, 0.15),
            max_gap_seconds=min(
                _env_float("CAMERA_CROSSING_MAX_GAP_SECONDS", 8.0, 0.5, 30.0),
                track_timeout * 0.75,
            ),
            duplicate_window_seconds=_env_float("CAMERA_CROSSING_COOLDOWN_SECONDS", 1.0, 0.0, 30.0),
            track_ttl_seconds=track_timeout,
            min_origin_hits=_env_int("CAMERA_CROSSING_ORIGIN_FRAMES", 1, 1, 20),
            min_candidate_hits=_env_int("CAMERA_CROSSING_CONFIRM_FRAMES", 1, 1, 20),
            min_displacement_px=_env_float("CAMERA_CROSSING_MIN_DISPLACEMENT_PX", 4.0, 1.0, 250.0),
            min_motion_consistency=_env_float("CAMERA_MOTION_MIN_CONSISTENCY", 0.20, 0.05, 1.0),
            min_box_stability=_env_float("CAMERA_MOTION_MIN_BOX_STABILITY", 0.05, 0.01, 0.9),
            count_exits=_env_bool("CAMERA_COUNT_EXITS", False),
        )

    def set_gate_settings(
        self,
        line_y: float,
        entry_flow: str,
        revision: int = 0,
        session_id: str | None = None,
    ) -> None:
        if isinstance(line_y, bool) or not isinstance(line_y, (int, float)):
            raise ValueError("The saved camera gate line is invalid.")
        if not isinstance(entry_flow, str):
            raise ValueError("The saved camera entry direction is invalid.")
        if entry_flow not in {"top-to-bottom", "bottom-to-top"}:
            raise ValueError("Camera entry direction must be top-to-bottom or bottom-to-top.")
        if not 0.25 <= float(line_y) <= 0.75:
            raise ValueError("The saved camera gate line is outside the supported range.")
        if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
            raise ValueError("The saved camera settings revision is invalid.")
        if session_id is not None and (not isinstance(session_id, str) or not session_id):
            session_id = None
        updated_line = float(line_y)
        if (updated_line, entry_flow, session_id) != (self.line_y, self.entry_flow, self.counting_session_id):
            self.line_y = updated_line
            self.entry_flow = entry_flow
            self.counting_session_id = session_id
            self.crossing_tracker = self._new_crossing_tracker()
            self._inside_tracking_ids.clear()
            self._inside_goat_ids.clear()
            self._inside_sheep_ids.clear()
            self.entries_total = 0
            self.exits_total = 0
            self.goat_entries_total = 0
            self.goat_exits_total = 0
            self.sheep_entries_total = 0
            self.sheep_exits_total = 0
        self.config_revision = revision
        self.settings_ready = True

    def acknowledge_crossings(self, event_keys: list[str]) -> None:
        self.outbox.acknowledge(event_keys)

    def archive_unrecorded_crossings(self, outcomes: list[dict[str, str]]) -> int:
        return self.outbox.archive_unrecorded(outcomes)

    @staticmethod
    def _prediction(observation: MotionObservation, width: int = 640, height: int = 360) -> dict[str, Any]:
        x1, y1, x2, y2 = observation.bbox
        species = observation.species if observation.species in {"goat", "sheep"} else "unknown"
        max_w = float(max(1, width))
        max_h = float(max(1, height))
        clamped_x1 = max(0.0, min(max_w - 1.0, float(x1)))
        clamped_y1 = max(0.0, min(max_h - 1.0, float(y1)))
        clamped_x2 = min(max_w, max(clamped_x1 + 1.0, float(x2)))
        clamped_y2 = min(max_h, max(clamped_y1 + 1.0, float(y2)))
        return {
            "class": species,
            "animal_type": species,
            "confidence": round(
                observation.confidence if observation.species in {"goat", "sheep"}
                else min(0.95, max(0.45, observation.movement_consistency)),
                4,
            ),
            "bbox": {"x1": clamped_x1, "y1": clamped_y1, "x2": clamped_x2, "y2": clamped_y2},
            "tracking_id": observation.tracking_id,
            # Keep the gateway/API's legacy confirmed state while exposing the
            # richer OpenCV lifecycle for local diagnostics and overlays.
            "state": "ACTIVE" if observation.confirmed else "DETECTED",
            "tracking_state": observation.state,
            "observed": observation.observed,
            "confirmed": observation.confirmed,
            "movement_consistency": observation.movement_consistency,
            "box_stability": observation.box_stability,
            "movement_px": observation.movement,
        }

    def _validated_contours(self, mask: np.ndarray) -> tuple[list[Box], list[RejectedRegion], dict[str, int]]:
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        boxes: list[Box] = []
        rejected: list[RejectedRegion] = []
        counts = {"too_small": 0, "too_large": 0, "fragmented": 0}
        for contour in contours:
            area = cv2.contourArea(contour)
            x, y, width, height = cv2.boundingRect(contour)
            box = (float(x), float(y), float(x + width), float(y + height))
            if area < self._min_contour_area:
                counts["too_small"] += 1
                rejected.append((x, y, width, height, "too-small"))
                continue
            if area > self._max_contour_area:
                counts["too_large"] += 1
                rejected.append((x, y, width, height, "too-large"))
                continue
            aspect = width / max(1.0, float(height))
            fill_ratio = area / max(1.0, float(width * height))
            hull_area = cv2.contourArea(cv2.convexHull(contour))
            solidity = area / max(1.0, hull_area)
            if (
                width < self.motion_config.min_contour_width
                or height < self.motion_config.min_contour_height
                or aspect < self.motion_config.min_aspect_ratio
                or aspect > self.motion_config.max_aspect_ratio
                or fill_ratio < self.motion_config.min_fill_ratio
                or solidity < self.motion_config.min_solidity
            ):
                counts["fragmented"] += 1
                rejected.append((x, y, width, height, "fragmented"))
                continue
            boxes.append(box)

        # Merge only elongated edge fragments whose shared span and bounded union
        # indicate one moving silhouette; ordinary neighboring boxes stay separate.
        merged: list[Box] = []
        for box in boxes:
            candidate = box
            index = 0
            while index < len(merged):
                existing = merged[index]
                overlap_x = max(0.0, min(candidate[2], existing[2]) - max(candidate[0], existing[0]))
                overlap_y = max(0.0, min(candidate[3], existing[3]) - max(candidate[1], existing[1]))
                candidate_width = candidate[2] - candidate[0]
                candidate_height = candidate[3] - candidate[1]
                existing_width = existing[2] - existing[0]
                existing_height = existing[3] - existing[1]
                horizontal_gap = max(0.0, max(candidate[0], existing[0]) - min(candidate[2], existing[2]))
                vertical_gap = max(0.0, max(candidate[1], existing[1]) - min(candidate[3], existing[3]))
                horizontal_fragments = (
                    overlap_y / min(candidate_height, existing_height) >= 0.7
                    and max(candidate_width / candidate_height, existing_width / existing_height) <= 0.35
                    and horizontal_gap <= 0.8 * min(candidate_height, existing_height)
                    and max(candidate[2], existing[2]) - min(candidate[0], existing[0])
                    <= 2.0 * max(candidate_height, existing_height)
                )
                vertical_fragments = (
                    overlap_x / min(candidate_width, existing_width) >= 0.7
                    and max(candidate_height / candidate_width, existing_height / existing_width) <= 0.35
                    and vertical_gap <= 0.8 * min(candidate_width, existing_width)
                    and max(candidate[3], existing[3]) - min(candidate[1], existing[1])
                    <= 2.0 * max(candidate_width, existing_width)
                )
                if horizontal_fragments or vertical_fragments:
                    candidate = (
                        min(candidate[0], existing[0]),
                        min(candidate[1], existing[1]),
                        max(candidate[2], existing[2]),
                        max(candidate[3], existing[3]),
                    )
                    merged.pop(index)
                    index = 0
                    continue
                index += 1
            merged.append(candidate)
        boxes = merged
        boxes.sort(key=lambda box: (box[2] - box[0]) * (box[3] - box[1]), reverse=True)

        # Remove overlapping duplicate regions while keeping disjoint nearby animals separate.
        unique: list[Box] = []
        for box in boxes:
            duplicate = False
            for existing in unique:
                intersection_width = max(0.0, min(box[2], existing[2]) - max(box[0], existing[0]))
                intersection_height = max(0.0, min(box[3], existing[3]) - max(box[1], existing[1]))
                intersection = intersection_width * intersection_height
                smaller_area = min(
                    (box[2] - box[0]) * (box[3] - box[1]),
                    (existing[2] - existing[0]) * (existing[3] - existing[1]),
                )
                if smaller_area > 0 and intersection / smaller_area >= 0.7:
                    duplicate = True
                    break
            if not duplicate:
                unique.append(box)
        return unique, rejected, counts

    def _save_debug(
        self,
        frame: np.ndarray,
        raw: np.ndarray,
        shadow: np.ndarray,
        filtered: np.ndarray,
        rejected: list[RejectedRegion],
        now: float,
    ) -> None:
        if not self._debug_enabled or now - self._last_debug_write_at < 1.0:
            return
        debug_dir = ROOT / "state" / "motion-debug"
        debug_dir.mkdir(parents=True, exist_ok=True)

        rejected_frame = frame.copy()
        for x, y, width, height, reason in rejected:
            cv2.rectangle(rejected_frame, (x, y), (x + width, y + height), (0, 165, 255), 1)
            cv2.putText(
                rejected_frame,
                reason,
                (x, max(12, y - 3)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.35,
                (0, 165, 255),
                1,
                cv2.LINE_AA,
            )
        line_y = round(self.line_y * frame.shape[0])
        cv2.line(rejected_frame, (0, line_y), (frame.shape[1] - 1, line_y), (255, 160, 0), 2)
        cv2.putText(
            rejected_frame,
            f"Gate {self.entry_flow} @ {self.line_y:.3f}",
            (8, max(16, line_y - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (255, 160, 0),
            1,
            cv2.LINE_AA,
        )
        diagnostics = self._last_motion_diagnostics
        cv2.putText(
            rejected_frame,
            (
                f"Illumination dV={diagnostics.get('illumination_delta', 0):.1f} "
                f"coherence={diagnostics.get('illumination_coherence', 0):.2f} "
                f"shadow={diagnostics.get('shadow_pixels', 0)} "
                f"global={diagnostics.get('global_lighting_change', False)}"
            ),
            (8, 18),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.45,
            (255, 255, 0),
            1,
            cv2.LINE_AA,
        )
        for track in self._last_motion_diagnostics.get("tracks", []):
            if not track.get("confirmed") or track.get("state") in {"LOST", "EXPIRED"}:
                continue
            if not isinstance(track.get("bbox"), list):
                continue
            x1, y1, x2, y2 = (int(value) for value in track["bbox"])
            color = (0, 200, 255) if track.get("state") in {
                "TEMPORARILY_STATIONARY", "WAITING", "WAITING_TO_CROSS",
                "TEMPORARILY_OCCLUDED", "AMBIGUOUS",
            } else (0, 255, 0)
            cv2.rectangle(rejected_frame, (x1, y1), (x2, y2), color, 2)
            center = ((x1 + x2) // 2, (y1 + y2) // 2)
            cv2.circle(rejected_frame, center, 4, color, -1)
            queue = (
                f" {track.get('queue_direction')}#{track.get('queue_position')}"
                if track.get("queue_position") is not None else ""
            )
            gate_distance = track.get("gate_distance_px")
            gate_text = f" {gate_distance:.0f}px" if isinstance(gate_distance, (int, float)) else ""
            if track.get("priority"):
                cv2.circle(rejected_frame, center, 8, (255, 255, 0), 2)
            cv2.putText(
                rejected_frame,
                f"T-{track['tracking_id']} {track['state']}{queue}{gate_text} {track.get('movement_direction', '')}",
                (x1, max(14, y1 - 4)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.4,
                color,
                1,
                cv2.LINE_AA,
            )
        for filename, image in (
            ("original-frame.jpg", frame),
            ("raw-mask.jpg", raw),
            ("shadow-mask.jpg", shadow),
            ("filtered-mask.jpg", filtered),
            ("candidates.jpg", rejected_frame),
        ):
            success, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 60])
            if success:
                temporary = debug_dir / f"{filename}.tmp"
                temporary.write_bytes(encoded.tobytes())
                temporary.replace(debug_dir / filename)
        temporary_json = debug_dir / "tracks.json.tmp"
        temporary_json.write_text(json.dumps(self._last_motion_diagnostics, separators=(",", ":")), encoding="utf-8")
        temporary_json.replace(debug_dir / "tracks.json")
        self._last_debug_write_at = now

    def _recover_stationary_tracks(
        self,
        gray: np.ndarray,
        boxes: list[Box],
        now: float,
    ) -> list[Box]:
        """Use each confirmed track's local image template to retain a visible animal.

        Motion contours disappear when a stationary animal is absorbed into the
        background model. A small, per-track template search provides a fresh
        visual observation in that case, without adding a second frame pipeline.
        """
        recovered: list[Box] = []
        base_distance = self._motion_tracker.config.max_tracking_distance_px
        search_radius = min(90, max(35, int(base_distance * 0.55)))
        match_interval = self.motion_config.template_interval_seconds
        minimum_score = self.motion_config.template_min_score
        minimum_texture = self.motion_config.template_min_texture

        for tracking_id, track in list(self._motion_tracker._tracks.items()):
            if not track.confirmed or now - track.last_seen_at > self._motion_tracker.config.lost_track_timeout_seconds:
                continue
            if (
                now - track.last_seen_at >= self._background_lost_grace_seconds
                and not self._template_has_foreground_evidence(gray, track.bbox)
            ):
                self._motion_tracker.expire_track(
                    tracking_id,
                    reason="empty_background_reacquired",
                )
                continue
            predicted_seconds = min(max(now - track.last_seen_at, 0.0), 0.5)
            center_x = track.centroid[0] + track.velocity_x * predicted_seconds
            center_y = track.centroid[1] + track.velocity_y * predicted_seconds
            if any(
                math.dist(((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), (center_x, center_y))
                <= base_distance
                for box in boxes
            ):
                continue
            template = self._track_templates.get(tracking_id)
            if template is None or template.size == 0:
                continue
            if float(np.std(template)) < minimum_texture:
                continue
            last_match_at = self._last_template_match_at.get(tracking_id, float("-inf"))
            if now - last_match_at + 1e-9 < match_interval:
                continue
            self._last_template_match_at[tracking_id] = now

            template_height, template_width = template.shape[:2]
            frame_height, frame_width = gray.shape[:2]
            left = max(0, int(center_x - search_radius - template_width / 2))
            top = max(0, int(center_y - search_radius - template_height / 2))
            right = min(frame_width, int(center_x + search_radius + template_width / 2))
            bottom = min(frame_height, int(center_y + search_radius + template_height / 2))
            search = gray[top:bottom, left:right]
            if search.shape[0] < template_height or search.shape[1] < template_width:
                continue
            match_map = cv2.matchTemplate(search, template, cv2.TM_CCOEFF_NORMED)
            _minimum, maximum, _minimum_point, maximum_point = cv2.minMaxLoc(match_map)
            if maximum < minimum_score:
                continue
            x1 = float(left + maximum_point[0])
            y1 = float(top + maximum_point[1])
            candidate = (x1, y1, x1 + template_width, y1 + template_height)
            candidate_center = ((candidate[0] + candidate[2]) / 2, (candidate[1] + candidate[3]) / 2)
            # A template match alone can keep a floor/rail texture alive forever.
            # Require foreground contrast against the learned empty-scene image
            # before treating a match as a stationary animal observation.
            if not self._template_has_foreground_evidence(gray, candidate):
                continue
            if any(
                math.dist(candidate_center, ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2))
                < min(template_width, template_height) * 0.45
                for box in boxes + recovered
            ):
                continue
            recovered.append(candidate)
        return recovered

    def _template_has_foreground_evidence(self, gray: np.ndarray, box: Box) -> bool:
        reference = self._scene_reference
        if reference is None or reference.shape != gray.shape:
            return False
        height, width = gray.shape[:2]
        x1 = max(0, min(width, int(round(box[0]))))
        y1 = max(0, min(height, int(round(box[1]))))
        x2 = max(x1, min(width, int(round(box[2]))))
        y2 = max(y1, min(height, int(round(box[3]))))
        current_patch = gray[y1:y2, x1:x2].astype(np.float32)
        reference_patch = reference[y1:y2, x1:x2]
        if current_patch.size < 64 or reference_patch.shape != current_patch.shape:
            return False
        signed_delta = current_patch - reference_patch
        # Ignore uniform illumination changes; retain local shape/texture
        # changes left by an animal against the learned empty-scene background.
        signed_delta -= float(np.median(signed_delta))
        residual = np.abs(signed_delta)
        mean_delta = float(np.mean(residual))
        changed_ratio = float(np.mean(residual >= max(6.0, self.motion_config.frame_diff_threshold * 0.5)))
        return (
            mean_delta >= self.motion_config.template_min_background_delta
            and changed_ratio >= self.motion_config.template_min_background_changed_ratio
        )

    def _refresh_track_templates(self, gray: np.ndarray, now: float) -> None:
        live_ids = set(self._motion_tracker._tracks)
        for tracking_id in list(self._track_templates):
            if tracking_id not in live_ids:
                self._track_templates.pop(tracking_id, None)
                self._last_template_match_at.pop(tracking_id, None)
        frame_height, frame_width = gray.shape[:2]
        for tracking_id, track in self._motion_tracker._tracks.items():
            if not track.confirmed or abs(track.last_seen_at - now) > 1e-6:
                continue
            box_width = max(1, round(track.bbox[2] - track.bbox[0]))
            box_height = max(1, round(track.bbox[3] - track.bbox[1]))
            center_x, center_y = track.observed_centroid
            x1 = max(0, min(frame_width - 1, round(center_x - box_width / 2)))
            y1 = max(0, min(frame_height - 1, round(center_y - box_height / 2)))
            x2 = min(frame_width, x1 + box_width)
            y2 = min(frame_height, y1 + box_height)
            template = gray[y1:y2, x1:x2]
            if template.size and float(np.std(template)) >= 2.0:
                self._track_templates[tracking_id] = template.copy()

    def _optical_flow_boxes(
        self,
        previous_gray: np.ndarray | None,
        current_gray: np.ndarray,
        at: float,
        is_night: bool = False,
    ) -> list[tuple[str, Box]]:
        if previous_gray is None or previous_gray.shape != current_gray.shape:
            return []
        p_gray = previous_gray
        c_gray = current_gray
        if is_night and self._night_enhance_enabled and enhance_night_grayscale is not None:
            p_gray = enhance_night_grayscale(previous_gray, clip_limit=2.0)
            c_gray = enhance_night_grayscale(current_gray, clip_limit=2.0)
        flow_boxes: list[tuple[str, Box]] = []
        height, width = c_gray.shape[:2]
        tracks = [track for track in self._motion_tracker.tracking_state().get("tracks", [])
                  if track.get("confirmed")
                  and at - float(track.get("last_seen_at", at))
                  <= self._motion_tracker.config.occlusion_grace_seconds]
        for track in tracks:
            tracking_id = track.get("tracking_id")
            raw_box = track.get("bbox")
            if not isinstance(tracking_id, str) or not isinstance(raw_box, list) or len(raw_box) != 4:
                continue
            x1, y1, x2, y2 = (int(round(value)) for value in raw_box)
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(width, x2), min(height, y2)
            if x2 - x1 < 12 or y2 - y1 < 12:
                continue
            roi_mask = np.full((y2 - y1, x2 - x1), 255, dtype=np.uint8)
            # Prevent a nearby track from borrowing the leader's feature points.
            for other in tracks:
                if other is track or not isinstance(other.get("bbox"), list):
                    continue
                ox1, oy1, ox2, oy2 = (int(round(value)) for value in other["bbox"])
                left, top = max(x1, ox1), max(y1, oy1)
                right, bottom = min(x2, ox2), min(y2, oy2)
                if right > left and bottom > top:
                    roi_mask[top - y1:bottom - y1, left - x1:right - x1] = 0
            corners = self.motion_config.flow_priority_max_corners if track.get("priority") else self.motion_config.flow_max_corners
            flow_qual = min(self.motion_config.flow_quality_level, 0.02) if is_night else self.motion_config.flow_quality_level
            points = cv2.goodFeaturesToTrack(
                p_gray[y1:y2, x1:x2],
                maxCorners=corners,
                qualityLevel=flow_qual,
                minDistance=max(1.0, self.motion_config.flow_min_distance - (1.0 if track.get("priority") else 0.0)),
                mask=roi_mask,
                blockSize=self.motion_config.flow_block_size,
            )
            if points is None or len(points) < self.motion_config.flow_min_points:
                continue
            points[:, 0, 0] += x1
            points[:, 0, 1] += y1
            moved, status, errors = cv2.calcOpticalFlowPyrLK(
                p_gray,
                c_gray,
                points,
                None,
                winSize=(21, 21),
                maxLevel=2,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03),
            )
            if moved is None or status is None:
                continue
            valid = status.reshape(-1).astype(bool)
            if errors is not None:
                valid &= errors.reshape(-1) < self.motion_config.flow_max_lk_error
            returned, returned_status, returned_errors = cv2.calcOpticalFlowPyrLK(
                c_gray,
                p_gray,
                moved,
                None,
                winSize=(21, 21),
                maxLevel=2,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03),
            )
            if returned is None or returned_status is None:
                continue
            valid &= returned_status.reshape(-1).astype(bool)
            forward_backward_error = np.linalg.norm(
                returned.reshape(-1, 2) - points.reshape(-1, 2), axis=1,
            )
            valid &= forward_backward_error <= self.motion_config.flow_forward_backward_px
            if returned_errors is not None:
                valid &= returned_errors.reshape(-1) < self.motion_config.flow_max_lk_error
            if int(valid.sum()) < self.motion_config.flow_min_points:
                continue
            offsets = moved.reshape(-1, 2)[valid] - points.reshape(-1, 2)[valid]
            dx, dy = (float(value) for value in np.median(offsets, axis=0))
            offset_lengths = np.linalg.norm(offsets, axis=1)
            mean_offset_length = float(np.mean(offset_lengths))
            flow_consistency = (
                math.hypot(float(np.mean(offsets[:, 0])), float(np.mean(offsets[:, 1])))
                / mean_offset_length
                if mean_offset_length > 1e-6 else 0.0
            )
            if (
                math.hypot(dx, dy) < self.motion_config.flow_min_displacement_px
                or flow_consistency < self.motion_config.flow_min_consistency
            ):
                continue
            if math.hypot(dx, dy) > max(
                45.0,
                math.hypot(x2 - x1, y2 - y1) * self.motion_config.flow_max_box_diagonal_ratio,
            ):
                continue
            box = (
                max(0.0, min(width - 1.0, x1 + dx)),
                max(0.0, min(height - 1.0, y1 + dy)),
                max(1.0, min(float(width), x2 + dx)),
                max(1.0, min(float(height), y2 + dy)),
            )
            if box[2] > box[0] and box[3] > box[1]:
                flow_boxes.append((tracking_id, box))
        return flow_boxes

    @staticmethod
    def _combine_motion_and_flow(
        contours: list[Box],
        flow_boxes: list[tuple[str, Box]],
    ) -> tuple[list[Box], dict[int, str], set[str], list[RejectedRegion]]:
        """Use each established track's flow as a one-to-one contour hint.

        A single connected motion blob containing several established tracks is
        not allowed to replace them with one large box. Separate flow boxes are
        retained only while their visual trajectories remain distinguishable.
        """
        by_contour: dict[int, list[tuple[str, Box]]] = {}
        unused: list[tuple[str, Box]] = []
        for tracking_id, flow_box in flow_boxes:
            flow_center = ((flow_box[0] + flow_box[2]) / 2.0, (flow_box[1] + flow_box[3]) / 2.0)
            flow_diag = math.hypot(flow_box[2] - flow_box[0], flow_box[3] - flow_box[1])
            matches: list[tuple[float, int]] = []
            for index, contour in enumerate(contours):
                x1, y1 = max(flow_box[0], contour[0]), max(flow_box[1], contour[1])
                x2, y2 = min(flow_box[2], contour[2]), min(flow_box[3], contour[3])
                intersection = max(0.0, x2 - x1) * max(0.0, y2 - y1)
                union = ((flow_box[2] - flow_box[0]) * (flow_box[3] - flow_box[1])
                         + (contour[2] - contour[0]) * (contour[3] - contour[1]) - intersection)
                overlap = intersection / union if union > 0 else 0.0
                contour_center = ((contour[0] + contour[2]) / 2.0, (contour[1] + contour[3]) / 2.0)
                distance = math.dist(flow_center, contour_center)
                if overlap >= 0.02 or distance <= max(24.0, flow_diag * 0.42):
                    matches.append((distance - overlap * flow_diag, index))
            if matches:
                _, index = min(matches)
                by_contour.setdefault(index, []).append((tracking_id, flow_box))
            else:
                unused.append((tracking_id, flow_box))

        result: list[Box] = []
        hints: dict[int, str] = {}
        ambiguous: set[str] = set()
        rejected: list[RejectedRegion] = []
        used_tracks: set[str] = set()
        for index, contour in enumerate(contours):
            members = by_contour.get(index, [])
            if not members:
                result.append(contour)
                continue
            if len(members) == 1:
                tracking_id, flow_box = members[0]
                contour_area = max(1.0, (contour[2] - contour[0]) * (contour[3] - contour[1]))
                flow_area = max(1.0, (flow_box[2] - flow_box[0]) * (flow_box[3] - flow_box[1]))
                chosen = flow_box if contour_area > flow_area * 2.5 else contour
                hints[len(result)] = tracking_id
                result.append(chosen)
                used_tracks.add(tracking_id)
                continue

            distinct = True
            for left_index, (left_id, left) in enumerate(members):
                for right_id, right in members[left_index + 1:]:
                    x1, y1 = max(left[0], right[0]), max(left[1], right[1])
                    x2, y2 = min(left[2], right[2]), min(left[3], right[3])
                    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
                    union = ((left[2] - left[0]) * (left[3] - left[1])
                             + (right[2] - right[0]) * (right[3] - right[1]) - inter)
                    overlap = inter / union if union > 0 else 0.0
                    left_center = ((left[0] + left[2]) / 2, (left[1] + left[3]) / 2)
                    right_center = ((right[0] + right[2]) / 2, (right[1] + right[3]) / 2)
                    min_diag = min(math.hypot(left[2] - left[0], left[3] - left[1]),
                                   math.hypot(right[2] - right[0], right[3] - right[1]))
                    if overlap >= 0.58 or math.dist(left_center, right_center) < max(8.0, min_diag * 0.22):
                        distinct = False
            if not distinct:
                ambiguous.update(tracking_id for tracking_id, _ in members)
                rejected.append((int(contour[0]), int(contour[1]),
                                 int(contour[2] - contour[0]), int(contour[3] - contour[1]),
                                 "ambiguous-merged-tracks"))
                continue
            for tracking_id, flow_box in members:
                hints[len(result)] = tracking_id
                result.append(flow_box)
                used_tracks.add(tracking_id)

        for tracking_id, flow_box in unused:
            if tracking_id in used_tracks or tracking_id in ambiguous:
                continue
            if any(
                min(flow_box[2], box[2]) > max(flow_box[0], box[0])
                and min(flow_box[3], box[3]) > max(flow_box[1], box[1])
                for box in result
            ):
                continue
            hints[len(result)] = tracking_id
            result.append(flow_box)
            used_tracks.add(tracking_id)
        return result, hints, ambiguous, rejected

    def _hybrid_predictions(
        self,
        frame: np.ndarray,
        blurred: np.ndarray,
        species_detections: list[dict[str, Any]] | None,
        detector_timestamp: float | None,
        original_width: int,
        original_height: int,
        width: int,
        height: int,
    ) -> tuple[list[dict[str, Any]], MotionUpdate, dict[str, Any]]:
        now = monotonic()
        scale_x = width / max(1, original_width)
        scale_y = height / max(1, original_height)
        detections: list[tuple[Box, dict[str, Any]]] = []
        static_detection_rejections = 0
        is_night = False
        if self._night_enhance_enabled and detect_night_mode is not None:
            is_night, lum, sat = detect_night_mode(frame)
            self._is_night_mode = is_night
            self._night_luminance = lum
            self._night_saturation = sat

        max_detector_age = _env_float("CAMERA_MAX_SNAPSHOT_AGE_SECONDS", 10.0, 1.0, 30.0)
        fresh = (
            species_detections is not None
            and detector_timestamp is not None
            and 0 <= now - detector_timestamp <= max_detector_age
        )
        if fresh:
            for detection in species_detections or []:
                if not isinstance(detection, dict) or detection.get("class") not in {"goat", "sheep"}:
                    continue
                confidence = detection.get("confidence")
                raw_box = detection.get("bbox")
                target_min_conf = self._hybrid_night_confidence if is_night else self._hybrid_single_hit_confidence
                min_conf = min(0.45, target_min_conf)
                if not isinstance(confidence, (int, float)) or confidence < min_conf or not isinstance(raw_box, dict):
                    continue
                try:
                    box = (
                        max(0.0, min(width - 1.0, float(raw_box["x1"]) * scale_x)),
                        max(0.0, min(height - 1.0, float(raw_box["y1"]) * scale_y)),
                        max(1.0, min(float(width), float(raw_box["x2"]) * scale_x)),
                        max(1.0, min(float(height), float(raw_box["y2"]) * scale_y)),
                    )
                except (KeyError, TypeError, ValueError, OverflowError):
                    continue
                bw = box[2] - box[0]
                bh = box[3] - box[1]
                if bw < 8 or bh < 8 or not all(math.isfinite(value) for value in box):
                    continue
                aspect = bw / max(1.0, bh)
                if aspect < 0.40 or aspect > 4.2:
                    continue
                if self._in_hybrid_static_background(box, width, height):
                    static_detection_rejections += 1
                    continue
                detections.append((box, {
                    "class": detection["class"],
                    "confidence": min(1.0, max(0.0, float(confidence))),
                }))

            # Ensure strictly a single detection per animal (class-agnostic deduplication)
            deduped_detections: list[tuple[Box, dict[str, Any]]] = []
            for d_box, d_meta in sorted(detections, key=lambda d: d[1].get("confidence", 0), reverse=True):
                d_area = max(1.0, (d_box[2] - d_box[0]) * (d_box[3] - d_box[1]))
                suppressed = False
                for k_box, _ in deduped_detections:
                    k_area = max(1.0, (k_box[2] - k_box[0]) * (k_box[3] - k_box[1]))
                    iw = max(0.0, min(d_box[2], k_box[2]) - max(d_box[0], k_box[0]))
                    ih = max(0.0, min(d_box[3], k_box[3]) - max(d_box[1], k_box[1]))
                    iarea = iw * ih
                    if iarea > 0:
                        iou = iarea / (d_area + k_area - iarea)
                        containment = iarea / min(d_area, k_area)
                        if iou >= 0.30 or containment >= 0.50:
                            suppressed = True
                            break
                if not suppressed:
                    deduped_detections.append((d_box, d_meta))
            detections = deduped_detections

        # A model frame is a complete detector snapshot. Do not mix flow boxes
        # into it: an overlapping flow and detector result could seed duplicate
        # IDs. Optical flow owns the frames between detector snapshots.
        # A confirmed animal box must not drift onto the known beam. Expire any
        # association already in a fixed background ROI before optical flow can
        # keep refreshing it from stationary wood texture.
        for track in list(self._motion_tracker.tracking_state().get("tracks", [])):
            raw_box = track.get("bbox")
            if isinstance(raw_box, list) and len(raw_box) == 4 and self._in_hybrid_static_background(
                tuple(float(value) for value in raw_box), width, height,
            ):
                self._motion_tracker.expire_track(
                    str(track.get("tracking_id")),
                    reason="static_background_region",
                )
        # Check for sudden IR-cut filter transition (day/night click)
        is_ir_transition = False
        if self._previous_gray is not None and self._previous_gray.shape == blurred.shape:
            raw_diff = float(np.mean(cv2.absdiff(blurred, self._previous_gray)))
            if raw_diff >= 45.0:
                is_ir_transition = True

        raw_flow_boxes = [] if (detections or is_ir_transition) else self._optical_flow_boxes(
            self._previous_gray, blurred, now, is_night=is_night
        )
        flow_boxes = []
        for tracking_id, flow_box in raw_flow_boxes:
            if self._in_hybrid_static_background(flow_box, width, height):
                self._motion_tracker.expire_track(tracking_id, reason="static_background_region")
                continue
            flow_boxes.append((tracking_id, flow_box))
        boxes: list[Box] = []
        detector_observations: dict[int, dict[str, Any]] = {}
        for box, metadata in detections:
            detector_observations[len(boxes)] = metadata
            boxes.append(box)
        for _tracking_id, flow_box in flow_boxes:
            boxes.append(flow_box)

        active_single_hit_conf = (
            self._hybrid_night_confidence if is_night else self._hybrid_single_hit_confidence
        )
        update = self._motion_tracker.update(
            boxes,
            now,
            frame_height=height,
            gate_line_y=self.line_y,
            detector_observations=detector_observations,
            detector_at=detector_timestamp if fresh else None,
            require_detector_confirmation=True,
            single_hit_confidence=active_single_hit_conf,
        )
        # Optical flow can keep finding stationary wood texture forever. In
        # hybrid mode it may bridge detector updates, but it cannot renew the
        # evidence that this is an animal. A confirmed track must receive a
        # fresh ML match within a bounded interval or it expires as uncertain.
        detector_timeout_ids: set[str] = set()
        for tracking_id, track in list(self._motion_tracker._tracks.items()):
            last_detector_at = track.last_detector_at
            if (
                track.confirmed
                and last_detector_at is not None
                and now - last_detector_at > self._hybrid_max_detector_gap_seconds
            ):
                self._motion_tracker.expire_track(
                    tracking_id,
                    reason="detector_confirmation_timeout",
                )
                detector_timeout_ids.add(tracking_id)
        if detector_timeout_ids:
            update = MotionUpdate(
                tuple(track for track in update.active if track.tracking_id not in detector_timeout_ids),
                tuple(track for track in update.displayed if track.tracking_id not in detector_timeout_ids),
                tuple(track for track in update.newly_active if track.tracking_id not in detector_timeout_ids),
                update.diagnostics,
            )
        self._previous_gray = blurred
        self._frames_seen += 1
        predictions = [self._prediction(track, width, height) for track in update.displayed]
        self._last_motion_diagnostics = {
            **update.diagnostics,
            "hybrid_mode": True,
            "detector_observations": len(detections),
            "optical_flow_tracks": len(flow_boxes),
            "static_background_rejections": static_detection_rejections,
            "detector_timeout_expirations": len(detector_timeout_ids),
            "night_mode": self._is_night_mode,
            "mean_luminance": round(self._night_luminance, 1),
            "mean_saturation": round(self._night_saturation, 1),
            "ir_transition": is_ir_transition,
            "detector_timestamp_age_ms": round(max(0.0, now - detector_timestamp) * 1000, 1)
            if fresh and detector_timestamp is not None else None,
        }
        self._save_hybrid_debug(frame, predictions, now)
        return predictions, update, {"width": width, "height": height}

    def _save_hybrid_debug(
        self,
        frame: np.ndarray,
        predictions: list[dict[str, Any]],
        now: float,
    ) -> None:
        if not self._debug_enabled or now - self._last_debug_write_at < 1.0:
            return
        debug_dir = self._debug_dir
        debug_dir.mkdir(parents=True, exist_ok=True)
        image = frame.copy()
        line_y = round(self.line_y * image.shape[0])
        cv2.line(image, (0, line_y), (image.shape[1] - 1, line_y), (255, 160, 0), 2)
        cv2.putText(
            image,
            f"Gate {self.entry_flow} @ {self.line_y:.3f}",
            (8, max(16, line_y - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.45,
            (255, 160, 0),
            1,
            cv2.LINE_AA,
        )
        for prediction in predictions:
            box = prediction.get("bbox")
            try:
                if isinstance(box, dict):
                    x1, y1, x2, y2 = (int(float(box[key])) for key in ("x1", "y1", "x2", "y2"))
                elif isinstance(box, list) and len(box) == 4:
                    x1, y1, x2, y2 = (int(value) for value in box)
                else:
                    continue
            except (KeyError, TypeError, ValueError, OverflowError):
                continue
            state = str(prediction.get("tracking_state", prediction.get("state", "TRACKED")))
            color = (0, 200, 255) if state in {
                "TEMPORARILY_STATIONARY", "WAITING_TO_CROSS", "TEMPORARILY_OCCLUDED",
            } else (0, 255, 0)
            cv2.rectangle(image, (x1, y1), (x2, y2), color, 2)
            cv2.putText(
                image,
                f"T-{prediction.get('tracking_id', '?')} {prediction.get('class', '?')} "
                f"{float(prediction.get('confidence', 0)):.2f} {state}",
                (x1, max(14, y1 - 4)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.38,
                color,
                1,
                cv2.LINE_AA,
            )
        ok, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 78])
        if ok:
            temporary = debug_dir / "tracking.jpg.tmp"
            temporary.write_bytes(encoded.tobytes())
            temporary.replace(debug_dir / "tracking.jpg")
        details = {
            **self._last_motion_diagnostics,
            "predictions": predictions,
            "gate_line_y": self.line_y,
            "entry_flow": self.entry_flow,
        }
        temporary_json = debug_dir / "tracking.json.tmp"
        temporary_json.write_text(json.dumps(details, separators=(",", ":")), encoding="utf-8")
        temporary_json.replace(debug_dir / "tracking.json")
        self._last_debug_write_at = now

    def _detect_local_illumination(self, gray: np.ndarray) -> tuple[np.ndarray, dict[str, Any]]:
        """Mask broad local light changes when the underlying scene texture is unchanged."""
        if self._scene_reference is None or self._scene_reference.shape != gray.shape:
            self._scene_reference = gray.astype(np.float32)
            return np.zeros_like(gray), {
                "local_illumination_regions": 0,
                "local_illumination_pixels": 0,
                "local_illumination_correlation": None,
            }

        reference = cv2.convertScaleAbs(self._scene_reference)
        changed = cv2.threshold(
            cv2.absdiff(gray, reference),
            self.motion_config.local_light_diff_threshold,
            255,
            cv2.THRESH_BINARY,
        )[1]
        suppressed = np.zeros_like(gray)
        minimum_area = self.motion_config.local_light_min_area_ratio * float(gray.size)
        if cv2.countNonZero(changed) < minimum_area:
            return suppressed, {
                "local_illumination_regions": 0,
                "local_illumination_pixels": 0,
                "local_illumination_correlation": None,
            }
        changed = cv2.morphologyEx(changed, cv2.MORPH_CLOSE, self._open_kernel)
        contours, _ = cv2.findContours(changed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        matched = 0
        best_correlation: float | None = None
        for contour in contours:
            if cv2.contourArea(contour) < minimum_area:
                continue
            x, y, width, height = cv2.boundingRect(contour)
            if width < 8 or height < 8:
                continue
            local_contour = contour.copy()
            local_contour[:, :, 0] -= x
            local_contour[:, :, 1] -= y
            component = np.zeros((height, width), dtype=np.uint8)
            cv2.drawContours(component, [local_contour], -1, 255, cv2.FILLED)
            selected = component > 0
            previous_values = reference[y:y + height, x:x + width][selected].astype(np.float32)
            current_values = gray[y:y + height, x:x + width][selected].astype(np.float32)
            if previous_values.size < 32:
                continue
            previous_centered = previous_values - float(previous_values.mean())
            current_centered = current_values - float(current_values.mean())
            previous_energy = float(np.linalg.norm(previous_centered))
            current_energy = float(np.linalg.norm(current_centered))
            minimum_energy = self.motion_config.local_light_min_texture_std * math.sqrt(previous_values.size)
            if previous_energy < minimum_energy or current_energy < minimum_energy:
                continue
            correlation = float(np.dot(previous_centered, current_centered) / (previous_energy * current_energy))
            best_correlation = correlation if best_correlation is None else max(best_correlation, correlation)
            if correlation < self.motion_config.local_light_min_correlation:
                continue

            expanded = cv2.dilate(component, self._open_kernel)
            suppressed[y:y + height, x:x + width] = cv2.bitwise_or(
                suppressed[y:y + height, x:x + width],
                expanded,
            )
            matched += 1

        return suppressed, {
            "local_illumination_regions": matched,
            "local_illumination_pixels": int(cv2.countNonZero(suppressed)),
            "local_illumination_correlation": (
                round(best_correlation, 3) if best_correlation is not None else None
            ),
        }

    def _update_scene_reference(
        self,
        gray: np.ndarray,
        foreground: np.ndarray,
        local_illumination: np.ndarray,
        *,
        scene_stable: bool,
    ) -> None:
        if self._scene_reference is None or not scene_stable:
            return
        stable_background = cv2.inRange(foreground, 0, 0)
        if cv2.countNonZero(local_illumination):
            stable_background = cv2.bitwise_and(
                stable_background,
                cv2.bitwise_not(local_illumination),
            )
        cv2.accumulateWeighted(
            gray,
            self._scene_reference,
            self.motion_config.scene_reference_learning_rate,
            mask=stable_background,
        )

    def _camera_shift_is_distributed(
        self,
        previous: np.ndarray,
        current: np.ndarray,
        expected_shift: tuple[float, float],
        sample_scale: float,
    ) -> bool:
        """Require a similar shift across several image tiles to reject moving animals."""
        rows = columns = 4
        height, width = current.shape[:2]
        inliers = 0
        inlier_rows: set[int] = set()
        inlier_columns: set[int] = set()
        consistency_limit = self.motion_config.camera_shift_tile_consistency_px * sample_scale
        minimum_response = max(0.08, self.motion_config.camera_shift_min_response * 0.5)
        for row in range(rows):
            top = row * height // rows
            bottom = (row + 1) * height // rows
            for column in range(columns):
                left = column * width // columns
                right = (column + 1) * width // columns
                before = previous[top:bottom, left:right]
                after = current[top:bottom, left:right]
                if before.size == 0 or min(before.shape) < 24:
                    continue
                if min(float(np.std(before)), float(np.std(after))) < 1.5:
                    continue
                key = (before.shape[1], before.shape[0])
                window = self._camera_tile_windows.get(key)
                if window is None:
                    if len(self._camera_tile_windows) >= 16:
                        self._camera_tile_windows.clear()
                    window = cv2.createHanningWindow(key, cv2.CV_32F)
                    self._camera_tile_windows[key] = window
                try:
                    shift, response = cv2.phaseCorrelate(before, after, window)
                except cv2.error:
                    continue
                if (
                    response >= minimum_response
                    and math.dist(shift, expected_shift) <= consistency_limit
                ):
                    inliers += 1
                    inlier_rows.add(row)
                    inlier_columns.add(column)
        return (
            inliers >= self.motion_config.camera_shift_min_tiles
            and len(inlier_rows) >= self.motion_config.camera_shift_min_rows
            and len(inlier_columns) >= self.motion_config.camera_shift_min_columns
        )

    def _opencv_predictions(
        self,
        frame: Any,
        species_detections: list[dict[str, Any]] | None = None,
        detector_timestamp: float | None = None,
    ) -> tuple[list[dict[str, Any]], MotionUpdate, dict[str, Any]]:
        if not isinstance(frame, np.ndarray):
            raise ValueError("OpenCV-based counting requires a NumPy frame.")
        height, width = frame.shape[:2]
        original_height, original_width = height, width
        if height <= 0 or width <= 0:
            raise ValueError("Camera frame dimensions are invalid.")

        resized = frame
        if max(width, height) > self.motion_config.max_frame_edge:
            scale = self.motion_config.max_frame_edge / float(max(width, height))
            resized = cv2.resize(frame, (int(width * scale), int(height * scale)), interpolation=cv2.INTER_AREA)
            height, width = resized.shape[:2]

        gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
        blurred = cv2.GaussianBlur(gray, (3, 3), 0)
        if self.hybrid_mode:
            return self._hybrid_predictions(
                resized,
                blurred,
                species_detections,
                detector_timestamp,
                original_width,
                original_height,
                width,
                height,
            )
        hsv = cv2.cvtColor(resized, cv2.COLOR_BGR2HSV)
        if self._previous_gray is not None and self._previous_gray.shape != blurred.shape:
            self._previous_gray = None
            self._previous_hsv = None
            self._previous_shift_gray = None
            self._camera_shift_window = None
            self._frame_diff_history.clear()
        previous_gray = self._previous_gray
        self._frames_seen += 1
        global_lighting_change = False
        difference: np.ndarray | None = None
        illumination_delta = 0.0
        illumination_coherence = 0.0
        camera_shift_px = 0.0
        camera_shift_response = 0.0
        camera_shift_changed_ratio = 0.0
        camera_movement = False
        if self._previous_gray is not None:
            signed_difference = blurred.astype(np.int16) - self._previous_gray.astype(np.int16)
            illumination_delta = float(np.median(signed_difference))
            illumination_coherence = float(np.mean(
                np.abs(signed_difference - illumination_delta)
                <= max(3.0, self._frame_diff_threshold / 3.0)
            ))
            compensated_difference = np.abs(signed_difference - illumination_delta).astype(np.uint8)
            difference = compensated_difference
            raw_difference = cv2.absdiff(blurred, self._previous_gray)
            camera_shift_changed_ratio = float(np.mean(raw_difference >= 24))
            global_lighting_change = (
                (
                    abs(illumination_delta) >= max(2.0, self._global_light_delta * 0.2)
                    and illumination_coherence >= 0.6
                )
                or (
                    float(np.mean(raw_difference)) >= self._global_light_delta
                    and float(np.mean(raw_difference >= 24)) >= self._global_changed_pixel_ratio
                )
            )
            sample_scale = min(
                1.0,
                self.motion_config.camera_shift_sample_edge / float(max(width, height)),
            )
            sample_width = max(64, int(round(width * sample_scale)))
            sample_height = max(64, int(round(height * sample_scale)))
            shift_frame = cv2.resize(
                blurred,
                (sample_width, sample_height),
                interpolation=cv2.INTER_AREA if sample_scale < 1.0 else cv2.INTER_LINEAR,
            ).astype(np.float32)
            if self._previous_shift_gray is not None and self._previous_shift_gray.shape == shift_frame.shape:
                if self._camera_shift_window is None or self._camera_shift_window.shape != shift_frame.shape:
                    self._camera_shift_window = cv2.createHanningWindow(
                        (sample_width, sample_height), cv2.CV_32F,
                    )
                try:
                    shift, camera_shift_response = cv2.phaseCorrelate(
                        self._previous_shift_gray, shift_frame, self._camera_shift_window,
                    )
                    camera_shift_px = math.hypot(*shift) / sample_scale
                    candidate_camera_shift = (
                        camera_shift_response >= self.motion_config.camera_shift_min_response
                        and camera_shift_px >= self.motion_config.camera_shift_threshold_px
                and camera_shift_changed_ratio >= self.motion_config.camera_shift_min_changed_ratio
                    )
                    camera_movement = candidate_camera_shift and self._camera_shift_is_distributed(
                        self._previous_shift_gray,
                        shift_frame,
                        shift,
                        sample_scale,
                    )
                except cv2.error:
                    camera_shift_px = 0.0
                    camera_shift_response = 0.0
            self._previous_shift_gray = shift_frame
        if global_lighting_change or camera_movement:
            self._lighting_suppress_frames = max(
                self._lighting_suppress_frames,
                self.motion_config.recovery_frames,
            )

        lighting_recovery = self._lighting_suppress_frames > 0
        learning_rate = self.motion_config.recovery_learning_rate if lighting_recovery else (
            self.motion_config.warmup_learning_rate
            if self._frames_seen <= self._warmup_frames
            else self.motion_config.background_learning_rate
        )
        foreground = self._background.apply(blurred, learningRate=learning_rate)
        raw_mask = foreground.copy() if self._debug_enabled else None
        shadow_mask = cv2.inRange(
            foreground,
            self.motion_config.shadow_value,
            self.motion_config.shadow_value,
        )
        local_illumination_mask, local_illumination_diagnostics = self._detect_local_illumination(blurred)
        shadow_mask = cv2.bitwise_or(shadow_mask, local_illumination_mask)
        if self._previous_hsv is not None:
            previous_hue = self._previous_hsv[:, :, 0].astype(np.int16)
            current_hue = hsv[:, :, 0].astype(np.int16)
            hue_delta = np.abs(current_hue - previous_hue)
            hue_delta = np.minimum(hue_delta, 180 - hue_delta)
            saturation_delta = cv2.absdiff(hsv[:, :, 1], self._previous_hsv[:, :, 1])
            value_delta = cv2.absdiff(hsv[:, :, 2], self._previous_hsv[:, :, 2])
            illumination_like = (
                (value_delta >= self._frame_diff_threshold)
                & (hue_delta <= 6)
                & (saturation_delta <= 12)
                & (foreground != 255)
            )
            shadow_mask[illumination_like] = 255
        filtered = cv2.threshold(
            foreground,
            self.motion_config.shadow_value,
            255,
            cv2.THRESH_BINARY,
        )[1]
        filtered = cv2.morphologyEx(filtered, cv2.MORPH_OPEN, self._open_kernel)
        filtered[local_illumination_mask > 0] = 0
        if self._frames_seen <= self._warmup_frames or lighting_recovery:
            self._frame_diff_history.clear()
        elif difference is not None:
            subtle_motion = cv2.threshold(
                difference,
                self._frame_diff_threshold,
                255,
                cv2.THRESH_BINARY,
            )[1]
            subtle_motion[shadow_mask > 0] = 0
            self._frame_diff_history.append(subtle_motion)
        if self._frame_diff_history:
            motion_hits = np.zeros_like(self._frame_diff_history[0])
            for historical_difference in self._frame_diff_history:
                cv2.add(motion_hits, historical_difference // 255, dst=motion_hits)
            accumulated_difference = cv2.threshold(
                motion_hits,
                self._frame_diff_min_hits - 1,
                255,
                cv2.THRESH_BINARY,
            )[1]
            accumulated_difference = cv2.morphologyEx(
                accumulated_difference,
                cv2.MORPH_OPEN,
                self._open_kernel,
            )
            # Temporal frame differences only support pixels that MOG2 also
            # considers foreground. OR-ing the masks promoted compression and
            # timestamp flicker into candidate contours on fixed shelter wood.
            temporal_support = cv2.dilate(accumulated_difference, self._close_kernel)
            filtered = cv2.bitwise_and(filtered, temporal_support)
        if lighting_recovery:
            filtered = cv2.bitwise_and(filtered, cv2.bitwise_not(
                cv2.threshold(
                    foreground,
                    self.motion_config.shadow_value,
                    255,
                    cv2.THRESH_BINARY,
                )[1],
            ))
        filtered = cv2.morphologyEx(filtered, cv2.MORPH_CLOSE, self._close_kernel)
        filtered[local_illumination_mask > 0] = 0
        local_illumination_active = local_illumination_diagnostics["local_illumination_regions"] > 0
        self._update_scene_reference(
            blurred,
            foreground,
            local_illumination_mask,
            scene_stable=(
                not global_lighting_change
                and not camera_movement
                and not lighting_recovery
                and not local_illumination_active
            ),
        )
        self._previous_hsv = hsv

        now = monotonic()
        rejected: list[RejectedRegion] = []
        rejected_counts = {"too_small": 0, "too_large": 0, "fragmented": 0}
        flow_boxes: list[tuple[str, Box]] = []
        track_id_hints: dict[int, str] = {}
        ambiguous_track_ids: set[str] = set()
        flow_rejected: list[RejectedRegion] = []
        if self._frames_seen <= self._warmup_frames:
            boxes: list[Box] = []
            update = self._motion_tracker.update(
                [], now, frame_height=height, gate_line_y=self.line_y,
                entry_flow=self.entry_flow, gray_frame=blurred,
            )
        else:
            boxes, rejected, rejected_counts = self._validated_contours(filtered)
            boxes.extend(self._recover_stationary_tracks(blurred, boxes, now))
            if not global_lighting_change and not camera_movement and not lighting_recovery:
                flow_boxes = self._optical_flow_boxes(previous_gray, blurred, now)
            boxes, track_id_hints, ambiguous_track_ids, flow_rejected = self._combine_motion_and_flow(
                boxes, flow_boxes,
            )
            update = self._motion_tracker.update(
                boxes,
                now,
                frame_height=height,
                gate_line_y=self.line_y,
                entry_flow=self.entry_flow,
                gray_frame=blurred,
                track_id_hints=track_id_hints,
                ambiguous_track_ids=ambiguous_track_ids,
            )
        self._previous_gray = blurred
        self._refresh_track_templates(blurred, now)
        if lighting_recovery and self._frames_seen > self._warmup_frames:
            self._lighting_suppress_frames -= 1

        displayed_predictions = [self._prediction(track, width, height) for track in update.displayed]
        self._last_debug_masks = (
            (raw_mask, shadow_mask, filtered, resized.copy())
            if self._debug_enabled and raw_mask is not None
            else None
        )
        rejected.extend(flow_rejected)
        self._last_debug_rejected = rejected
        self._last_motion_diagnostics = {
            **update.diagnostics,
            "raw_contours_rejected": rejected_counts,
            "accepted_regions": len(boxes),
            "optical_flow_tracks": len(flow_boxes),
            "flow_track_hints": len(track_id_hints),
            "ambiguous_track_ids": sorted(ambiguous_track_ids),
            "ambiguous_components": len(flow_rejected),
            "global_lighting_change": global_lighting_change,
            "illumination_delta": round(illumination_delta, 2),
            "illumination_coherence": round(illumination_coherence, 3),
            "brightness_change_score": round(abs(illumination_delta), 2),
            "lighting_recovery_frames": self._lighting_suppress_frames,
            "shadow_pixels": int(cv2.countNonZero(shadow_mask)),
            "camera_movement": camera_movement,
            "camera_shift_px": round(camera_shift_px, 2),
            "camera_shift_response": round(camera_shift_response, 3),
            "camera_shift_changed_ratio": round(camera_shift_changed_ratio, 3),
            "background_learning_rate": learning_rate,
            **local_illumination_diagnostics,
        }
        return displayed_predictions, update, {"width": width, "height": height}

    def process(
        self,
        frame: Any,
        *,
        species_detections: list[dict[str, Any]] | None = None,
        detector_timestamp: float | None = None,
        frame_timestamp: float | None = None,
    ) -> dict[str, Any]:
        start = perf_counter()
        if isinstance(frame_timestamp, (int, float)) and math.isfinite(frame_timestamp):
            if (
                self._last_frame_timestamp is not None
                and frame_timestamp - self._last_frame_timestamp > self._track_reset_gap_seconds
            ):
                self._reset_visual_state()
            self._last_frame_timestamp = float(frame_timestamp)
        displayed_predictions, observations, image = self._opencv_predictions(
            frame,
            species_detections,
            detector_timestamp,
        )
        # When a track first becomes ACTIVE, replay its confirmed trajectory so
        # a crossing during the confirmation window is not silently discarded.
        newly_active_ids = {track.tracking_id for track in observations.newly_active}
        timeline: dict[float, list[dict[str, Any]]] = {}
        for track in observations.newly_active:
            for observed_at, box in track.history:
                sample = MotionObservation(
                    tracking_id=track.tracking_id,
                    bbox=box,
                    at=observed_at,
                    movement=track.movement,
                    state="ACTIVE",
                    movement_consistency=track.movement_consistency,
                    box_stability=track.box_stability,
                    species=track.species,
                    confidence=track.confidence,
                )
                timeline.setdefault(observed_at, []).append(self._prediction(sample, image["width"], image["height"]))
        # Stationary but visually observed animals still refresh their side of
        # the line. Occlusion predictions remain display-only and never count.
        for track in observations.displayed:
            if not track.observed or not track.confirmed:
                continue
            if track.tracking_id not in newly_active_ids:
                timeline.setdefault(track.at, []).append(self._prediction(track, image["width"], image["height"]))

        new_events: list[dict[str, Any]] = []
        if self.settings_ready:
            for observed_at in sorted(timeline):
                new_events.extend(self.crossing_tracker.observe(
                    timeline[observed_at],
                    image["height"],
                    observed_at,
                    image["width"],
                ))

        if new_events:
            crossed_by_id = {
                event["tracking_id"]: event["event_type"]
                for event in new_events
            }
            for tracking_id, event_type in crossed_by_id.items():
                self._motion_tracker.mark_crossed(tracking_id, event_type)
            for prediction in displayed_predictions:
                event_type = crossed_by_id.get(prediction.get("tracking_id"))
                if event_type:
                    prediction["tracking_state"] = (
                        "CROSSED_ENTRY" if event_type == "ENTRY" else "CROSSED_EXIT"
                    )

        self._last_motion_diagnostics["crossings"] = {
            "events": new_events,
            "observations": self.crossing_tracker.last_diagnostics,
        }
        if self._debug_enabled and self._last_debug_masks is not None:
            raw, shadow, filtered, debug_frame = self._last_debug_masks
            self._save_debug(
                debug_frame,
                raw,
                shadow,
                filtered,
                self._last_debug_rejected,
                monotonic(),
            )

        queued_events: list[dict[str, Any]] = []
        for event in new_events:
            raw_tracker_id = str(event.get("tracking_id") or "")
            if not raw_tracker_id:
                continue
            if raw_tracker_id.isdigit():
                formatted_id = f"T-{int(raw_tracker_id):03d}"
            elif raw_tracker_id.startswith("T-"):
                num_part = raw_tracker_id[2:]
                formatted_id = f"T-{int(num_part):03d}" if num_part.isdigit() else raw_tracker_id
            else:
                formatted_id = f"T-{raw_tracker_id}"

            direction_name = "entry" if event.get("direction") == "IN" else "exit"
            animal = event.get("animal_type", "unknown")
            if event.get("direction") == "IN":
                self.entries_total += 1
                if animal == "goat":
                    self.goat_entries_total += 1
                elif animal == "sheep":
                    self.sheep_entries_total += 1
            else:
                self.exits_total += 1
                if animal == "goat":
                    self.goat_exits_total += 1
                elif animal == "sheep":
                    self.sheep_exits_total += 1

            valid_session_id = (
                self.counting_session_id
                if isinstance(self.counting_session_id, str) and len(self.counting_session_id) == 36
                else None
            )
            queued_events.append({
                "session_id": valid_session_id,
                "event_key": event["event_id"],
                "tracking_id": formatted_id,
                "animal_type": event["animal_type"],
                "direction": direction_name,
                "event_type": event["event_type"],
                "crossing_direction": event["crossing_direction"],
                "previous_side": event["origin_side"],
                "current_side": event["destination_side"],
                "previous_centroid": event["previous_centroid"],
                "current_centroid": event["current_centroid"],
                "line_y": event["line_y"],
                "crossing_margin": event["crossing_margin"],
                "frame_width": event["frame_width"],
                "frame_height": event["frame_height"],
                "minimum_displacement_px": event["minimum_displacement_px"],
                "track_state": event["track_state"],
                "validation_status": event["validation_status"],
                "confidence": round(float(event["confidence"]), 4),
                "config_revision": int(self.config_revision),
            })
        self.outbox.enqueue(queued_events)

        # Ensure verified animals observed inside the pen ('Nasa Kulungan') are reflected in entries_total immediately
        img_h = float(max(1, int(image.get("height", 360))))
        for pred in displayed_predictions:
            box = pred.get("bbox")
            tid = pred.get("tracking_id")
            species = pred.get("class")
            if isinstance(box, dict) and tid:
                y1 = float(box.get("y1", 0.0))
                y2 = float(box.get("y2", 0.0))
                cy = (y1 + y2) / (2.0 * img_h)
                is_inside = (
                    cy > self.line_y if self.entry_flow == "top-to-bottom" else cy < self.line_y
                )
                if is_inside and species in {"goat", "sheep"}:
                    self._inside_tracking_ids.add(str(tid))
                    if species == "goat":
                        self._inside_goat_ids.add(str(tid))
                    elif species == "sheep":
                        self._inside_sheep_ids.add(str(tid))

        effective_entries = max(self.entries_total, len(self._inside_tracking_ids))
        effective_goats = max(self.goat_entries_total, len(self._inside_goat_ids))
        effective_sheep = max(self.sheep_entries_total, len(self._inside_sheep_ids))
        self.entries_total = effective_entries
        self.goat_entries_total = effective_goats
        self.sheep_entries_total = effective_sheep

        elapsed_ms = (perf_counter() - start) * 1000.0
        return {
            "success": True,
            "animal_count": len(displayed_predictions),
            "entries_total": self.entries_total,
            "exits_total": self.exits_total,
            "goat_entries_total": self.goat_entries_total,
            "goat_exits_total": self.goat_exits_total,
            "sheep_entries_total": self.sheep_entries_total,
            "sheep_exits_total": self.sheep_exits_total,
            "model_version": "hybrid-ml-opencv" if self.hybrid_mode else "opencv-significant-motion",
            "inference_ms": float(elapsed_ms),
            "image": {"width": int(image["width"]), "height": int(image["height"])},
            "config_revision": self.config_revision,
            "crossings": self.outbox.pending(100),
            "predictions": displayed_predictions[:50],
        }
