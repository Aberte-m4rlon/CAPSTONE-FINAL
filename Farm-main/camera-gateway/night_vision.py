"""Adaptive Night Vision & Low-Light Enhancement for Tapo C320WS CCTV Streams.

Detects Infrared (IR) monochrome mode and low-light barn scenes. Applies
Contrast Limited Adaptive Histogram Equalization (CLAHE) and edge-preserving
noise reduction to restore animal silhouettes and texture in the dark.
"""

from __future__ import annotations

import logging
from typing import Tuple

import cv2
import numpy as np

logger = logging.getLogger("camera-gateway.night_vision")

# Default thresholds for Tapo C320WS night conditions:
# - IR mode has low saturation and nearly identical RGB channels.
# - Low-light night has mean value (V in HSV) < 88/255.
DEFAULT_NIGHT_SATURATION_THRESHOLD = 36.0
DEFAULT_NIGHT_CHROMA_DIFF_THRESHOLD = 32.0
DEFAULT_NIGHT_LUMINANCE_THRESHOLD = 88.0
DEFAULT_CLAHE_CLIP_LIMIT = 2.2
DEFAULT_CLAHE_TILE_GRID = (8, 8)


def detect_night_mode(
    frame: np.ndarray,
    saturation_threshold: float = DEFAULT_NIGHT_SATURATION_THRESHOLD,
    luminance_threshold: float = DEFAULT_NIGHT_LUMINANCE_THRESHOLD,
    chroma_diff_threshold: float = DEFAULT_NIGHT_CHROMA_DIFF_THRESHOLD,
) -> Tuple[bool, float, float]:
    """Determine whether the frame is in night/IR mode.

    Returns:
        is_night: True if frame is monochrome IR or low-light barn scene.
        mean_luminance: Average brightness (0-255).
        mean_saturation: Average color saturation (0-255).
    """
    if frame is None or frame.size == 0:
        return False, 0.0, 0.0

    if frame.ndim == 2:
        mean_lum = float(np.mean(frame))
        return True, mean_lum, 0.0

    if frame.shape[2] == 4:
        frame = cv2.cvtColor(frame, cv2.COLOR_BGRA2BGR)

    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    mean_sat = float(np.mean(hsv[:, :, 1]))
    mean_lum = float(np.mean(hsv[:, :, 2]))

    # Channel chroma variance: IR monochrome frames have near-zero difference between B, G, and R
    b_ch = frame[:, :, 0].astype(np.float32)
    g_ch = frame[:, :, 1].astype(np.float32)
    r_ch = frame[:, :, 2].astype(np.float32)
    chroma_diff = float(np.mean(np.abs(b_ch - g_ch) + np.abs(g_ch - r_ch)))

    # Night condition:
    # 1. Infrared mode: saturation is low or channels are nearly identical (monochrome IR)
    # 2. Or low luminance (dimly lit or dark barn walkway)
    is_night = (
        (mean_sat <= saturation_threshold)
        or (chroma_diff <= chroma_diff_threshold)
        or (mean_lum <= luminance_threshold)
    )
    return is_night, mean_lum, mean_sat


def enhance_night_frame(
    frame: np.ndarray,
    clip_limit: float = DEFAULT_CLAHE_CLIP_LIMIT,
    tile_grid: Tuple[int, int] = DEFAULT_CLAHE_TILE_GRID,
    denoise: bool = True,
) -> np.ndarray:
    """Apply adaptive contrast enhancement and mild denoising for night vision frames.

    Uses CLAHE on the luminance channel (LAB) so that contrast in shadows is
    brought out without blowing out the central IR hotspot or introducing clipping.
    """
    if frame is None or frame.size == 0:
        return frame

    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid)

    if frame.ndim == 2:
        enhanced = clahe.apply(frame)
        if denoise:
            enhanced = cv2.medianBlur(enhanced, 3)
        return enhanced

    if frame.shape[2] == 4:
        frame = cv2.cvtColor(frame, cv2.COLOR_BGRA2BGR)

    # Convert to LAB color space where L represents true perceptual lightness
    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)

    # Apply CLAHE only to L channel
    enhanced_l = clahe.apply(l_channel)

    # Light denoising on L channel to suppress camera sensor high-ISO speckle noise
    if denoise:
        enhanced_l = cv2.bilateralFilter(enhanced_l, d=5, sigmaColor=25, sigmaSpace=25)

    merged = cv2.merge([enhanced_l, a_channel, b_channel])
    enhanced_bgr = cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    return enhanced_bgr


def enhance_night_grayscale(
    gray: np.ndarray,
    clip_limit: float = DEFAULT_CLAHE_CLIP_LIMIT,
    tile_grid: Tuple[int, int] = DEFAULT_CLAHE_TILE_GRID,
    denoise: bool = True,
) -> np.ndarray:
    """Enhance a single-channel grayscale frame for optical flow feature tracking."""
    if gray is None or gray.size == 0:
        return gray
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid)
    enhanced = clahe.apply(gray)
    if denoise:
        enhanced = cv2.medianBlur(enhanced, 3)
    return enhanced

