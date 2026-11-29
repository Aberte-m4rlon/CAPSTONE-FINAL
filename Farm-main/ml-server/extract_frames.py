"""Extract sparse, quality-filtered, session-isolated frames from CCTV recordings."""

from __future__ import annotations

import argparse
import collections
import csv
from dataclasses import dataclass
from datetime import datetime
import math
from pathlib import Path
import sys

import cv2
import numpy as np


DEFAULT_RECORDINGS_DIR = Path(__file__).resolve().parent.parent / "camera-gateway" / "state" / "recordings"
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "datasets" / "goat_health_v2_candidate"
DEFAULT_PERSON_MODEL = Path(__file__).resolve().parent / "yolo11n.pt"
DEFAULT_COMBINED_MODEL = Path(__file__).resolve().parent / "models" / "per_class" / "combined_goat_sheep" / "weights" / "best.pt"
DEFAULT_NIGHTGATE_MODEL = Path(__file__).resolve().parent / "runs" / "species_detector" / "species-yolo11n-nightgate-v2" / "weights" / "best.pt"


@dataclass
class SegmentInfo:
    session_id: str
    path: Path
    fps: float
    frame_count: int
    duration_sec: float


@dataclass
class SessionMeta:
    session_id: str
    segments: list[SegmentInfo]
    total_duration_sec: float
    date_str: str
    lighting: str  # "day" or "night_ir"
    est_frames: int


@dataclass
class CandidateFrame:
    session_id: str
    split: str
    date_str: str
    seg_path: Path
    frame_idx: int
    timestamp_s: float
    blur_score: float
    brightness: float
    lighting: str
    jpeg_bytes: bytes = b""
    detected_by: str = "none"  # combined | nightgate | both | none


def dhash(gray: np.ndarray, hash_size: int = 8) -> int:
    resized = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    diff = resized[:, 1:] > resized[:, :-1]
    val = 0
    for bit in diff.flatten():
        val = (val << 1) | int(bool(bit))
    return val


def hamming_distance(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def frame_lighting(frame: np.ndarray) -> str:
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    mean_sat = float(np.mean(hsv[:, :, 1]))
    mean_val = float(np.mean(hsv[:, :, 2]))
    if mean_sat < 16.0 or mean_val < 65.0:
        return "night_ir"
    return "day"


def classify_session_lighting(segments: list[SegmentInfo]) -> str:
    if not segments:
        return "day"
    picks = [segments[0], segments[len(segments) // 2], segments[-1]]
    night_votes = 0
    total = 0
    for seg in picks:
        cap = cv2.VideoCapture(str(seg.path))
        if not cap.isOpened():
            cap.release()
            continue
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, seg.frame_count // 2))
        ok, frame = cap.read()
        cap.release()
        if ok and frame is not None:
            total += 1
            if frame_lighting(frame) == "night_ir":
                night_votes += 1
    return "night_ir" if total and night_votes > total / 2 else "day"


def scan_sessions(
    recordings_dir: Path,
    interval_seconds: float,
    max_per_session: int,
    min_session_seconds: float,
) -> tuple[list[SessionMeta], list[tuple[str, str]]]:
    included: list[SessionMeta] = []
    excluded: list[tuple[str, str]] = []
    if not recordings_dir.is_dir():
        return included, excluded

    for session_dir in sorted(p for p in recordings_dir.iterdir() if p.is_dir()):
        mp4_files = sorted(session_dir.glob("*.mp4"))
        if not mp4_files:
            excluded.append((session_dir.name, "0 mp4 files (empty directory)"))
            continue

        segs: list[SegmentInfo] = []
        for mp4 in mp4_files:
            if mp4.stat().st_size < 1024:
                continue
            cap = cv2.VideoCapture(str(mp4))
            if not cap.isOpened():
                cap.release()
                continue
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 10.0)
            if fps <= 0 or math.isnan(fps):
                fps = 10.0
            frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            cap.release()
            if frame_count <= 0:
                continue
            segs.append(
                SegmentInfo(
                    session_id=session_dir.name,
                    path=mp4,
                    fps=fps,
                    frame_count=frame_count,
                    duration_sec=frame_count / fps,
                )
            )

        if not segs:
            excluded.append(
                (
                    session_dir.name,
                    f"all {len(mp4_files)} mp4 files unreadable/unclosed (moov atom missing; ffmpeg unavailable to remux)",
                )
            )
            continue

        total_dur = sum(s.duration_sec for s in segs)
        if total_dur < min_session_seconds:
            excluded.append(
                (
                    session_dir.name,
                    f"total duration {total_dur:.1f}s < {min_session_seconds:.0f}s minimum ({len(segs)} mp4s)",
                )
            )
            continue

        earliest_mtime = min(s.path.stat().st_mtime for s in segs)
        date_str = datetime.fromtimestamp(earliest_mtime).strftime("%Y-%m-%d")
        lighting = classify_session_lighting(segs)
        est = min(max(1, int(total_dur // max(0.5, interval_seconds))), max_per_session)

        included.append(
            SessionMeta(
                session_id=session_dir.name,
                segments=segs,
                total_duration_sec=total_dur,
                date_str=date_str,
                lighting=lighting,
                est_frames=est,
            )
        )
    return included, excluded


def assign_session_splits(sessions: list[SessionMeta]) -> dict[str, str]:
    """Provisional session-isolated split assignment matching v1."""
    by_lighting = {
        "night_ir": sorted([s for s in sessions if s.lighting == "night_ir"], key=lambda s: (-s.est_frames, s.date_str, s.session_id)),
        "day": sorted([s for s in sessions if s.lighting == "day"], key=lambda s: (-s.est_frames, s.date_str, s.session_id)),
    }
    assignment: dict[str, str] = {}
    counts = {"train": 0, "val": 0, "test": 0}

    for idx, s in enumerate(by_lighting["night_ir"]):
        sp = ["train", "val", "test"][idx % 3]
        assignment[s.session_id] = sp
        counts[sp] += 1

    remaining_day = list(by_lighting["day"])
    for sp in ["val", "test"]:
        while counts[sp] < 3 and remaining_day:
            s = remaining_day.pop(0)
            assignment[s.session_id] = sp
            counts[sp] += 1

    for s in remaining_day:
        needs_balance = None
        for sp in ["val", "test"]:
            sp_frames = [x.est_frames for x in sessions if assignment.get(x.session_id) == sp]
            if sp_frames and max(sp_frames) > 0.5 * sum(sp_frames):
                needs_balance = sp
                break
        sp = needs_balance if needs_balance else "train"
        assignment[s.session_id] = sp
        counts[sp] += 1

    return assignment


def read_single_frame(seg_path: Path, frame_idx: int) -> np.ndarray | None:
    cap = cv2.VideoCapture(str(seg_path))
    if not cap.isOpened():
        cap.release()
        return None
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
    ok, frame = cap.read()
    cap.release()
    return frame if ok and frame is not None else None


def encode_jpeg(frame: np.ndarray, quality: int = 92) -> tuple[bytes, np.ndarray]:
    """Encode to JPEG bytes and decode back so inference runs on the exact saved image."""
    ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise RuntimeError("cv2.imencode failed")
    raw_bytes = buf.tobytes()
    decoded = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if decoded is None:
        raise RuntimeError("cv2.imdecode failed")
    return raw_bytes, decoded


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract clean frames from camera-gateway recordings.")
    parser.add_argument("--recordings-dir", type=Path, default=DEFAULT_RECORDINGS_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--person-model", type=Path, default=DEFAULT_PERSON_MODEL)
    parser.add_argument("--combined-model", type=Path, default=DEFAULT_COMBINED_MODEL)
    parser.add_argument("--nightgate-model", type=Path, default=DEFAULT_NIGHTGATE_MODEL)
    parser.add_argument("--interval-seconds", type=float, default=4.0, help="Seconds between sampled frames.")
    parser.add_argument("--max-per-session", type=int, default=150, help="Max clean frames per session.")
    parser.add_argument("--min-session-seconds", type=float, default=30.0, help="Ignore sessions shorter than this.")
    parser.add_argument("--blur-threshold", type=float, default=40.0, help="Min Laplacian variance.")
    parser.add_argument("--min-brightness", type=float, default=25.0)
    parser.add_argument("--max-brightness", type=float, default=235.0)
    parser.add_argument("--dedupe-hamming", type=int, default=3, help="Max dHash Hamming distance treated as duplicate.")
    parser.add_argument("--dedupe-window", type=int, default=10, help="Compare against most recent N kept frames.")
    parser.add_argument("--person-reject-conf", type=float, default=0.30, help="Move to _flagged_people/ at >= this conf.")
    parser.add_argument("--person-review-conf", type=float, default=0.15, help="Move to _person_review/ at [review, reject).")
    parser.add_argument("--species-conf", type=float, default=0.15, help="Low confidence threshold for goat/sheep union.")
    parser.add_argument("--empty-ratio", type=float, default=0.05, help="Max fraction of empty negative frames per split.")
    parser.add_argument("--dry-run", action="store_true", help="Scan, dedupe, and run detectors without writing images.")
    args = parser.parse_args()

    sessions, excluded = scan_sessions(
        args.recordings_dir.resolve(),
        args.interval_seconds,
        args.max_per_session,
        args.min_session_seconds,
    )
    if not sessions:
        print(f"ERROR: No eligible MP4 recordings found under {args.recordings_dir}", file=sys.stderr)
        return 1

    split_map = assign_session_splits(sessions)

    from ultralytics import YOLO

    person_model = YOLO(str(args.person_model.resolve()))
    combined_model = YOLO(str(args.combined_model.resolve()))
    nightgate_model = YOLO(str(args.nightgate_model.resolve()))

    out_root = args.output_dir.resolve()
    flagged_people_dir = out_root / "_flagged_people"
    person_review_dir = out_root / "_person_review"
    if not args.dry_run:
        flagged_people_dir.mkdir(parents=True, exist_ok=True)
        person_review_dir.mkdir(parents=True, exist_ok=True)
        for sp in ["train", "val", "test"]:
            (out_root / "images" / sp).mkdir(parents=True, exist_ok=True)

    dropped = {"dark_bright": 0, "blur": 0, "dedupe": 0, "cap": 0, "person_ge30": 0, "person_15_30": 0, "empty": 0}
    split_candidates: dict[str, list[CandidateFrame]] = {"train": [], "val": [], "test": []}
    per_session_clean: dict[str, int] = {}
    saved_by_nightgate = collections.Counter()

    # Pass 1: Scan ENTIRE session duration -> dark/bright, blur, dHash<=3 (window=10) -> even linspace cap=150
    for s in sorted(sessions, key=lambda x: x.session_id):
        sp = split_map[s.session_id]
        clean: list[CandidateFrame] = []
        recent_hashes: list[int] = []

        for seg in s.segments:
            cap = cv2.VideoCapture(str(seg.path))
            if not cap.isOpened():
                cap.release()
                continue
            step_frames = max(1, int(round(seg.fps * args.interval_seconds)))
            frame_idx = 0
            while frame_idx < seg.frame_count:
                cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                brightness = float(np.mean(gray))
                if not (args.min_brightness <= brightness <= args.max_brightness):
                    dropped["dark_bright"] += 1
                    frame_idx += step_frames
                    continue
                blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                if blur_score < args.blur_threshold:
                    dropped["blur"] += 1
                    frame_idx += step_frames
                    continue
                h = dhash(gray)
                if any(hamming_distance(h, prev) <= args.dedupe_hamming for prev in recent_hashes[-args.dedupe_window :]):
                    dropped["dedupe"] += 1
                    frame_idx += step_frames
                    continue
                recent_hashes.append(h)
                clean.append(
                    CandidateFrame(
                        session_id=s.session_id,
                        split=sp,
                        date_str=s.date_str,
                        seg_path=seg.path,
                        frame_idx=frame_idx,
                        timestamp_s=round(frame_idx / seg.fps, 2),
                        blur_score=round(blur_score, 2),
                        brightness=round(brightness, 2),
                        lighting=frame_lighting(frame),
                    )
                )
                frame_idx += step_frames
            cap.release()

        if len(clean) > args.max_per_session:
            idxs = np.linspace(0, len(clean) - 1, args.max_per_session, dtype=int)
            dropped["cap"] += len(clean) - len(idxs)
            clean = [clean[i] for i in idxs]
        per_session_clean[s.session_id] = len(clean)

        # Pass 2: Encode exact JPEG buffer ONCE, run person check + union goat/sheep check on that exact JPEG
        for cand in clean:
            raw_frame = read_single_frame(cand.seg_path, cand.frame_idx)
            if raw_frame is None:
                continue
            jpeg_bytes, jpg_img = encode_jpeg(raw_frame, quality=92)
            cand.jpeg_bytes = jpeg_bytes

            p_res = person_model.predict(jpg_img, classes=[0], conf=args.person_review_conf, verbose=False)
            p_conf = float(p_res[0].boxes.conf.max()) if p_res and len(p_res[0].boxes) > 0 else 0.0
            fname = f"{cand.session_id[:8]}_{cand.seg_path.stem}_f{cand.frame_idx:06d}.jpg"
            if p_conf >= args.person_reject_conf:
                dropped["person_ge30"] += 1
                if not args.dry_run:
                    (flagged_people_dir / fname).write_bytes(jpeg_bytes)
                continue
            if p_conf >= args.person_review_conf:
                dropped["person_15_30"] += 1
                if not args.dry_run:
                    (person_review_dir / fname).write_bytes(jpeg_bytes)
                continue

            c_res = combined_model.predict(jpg_img, conf=args.species_conf, verbose=False)
            n_res = nightgate_model.predict(jpg_img, conf=args.species_conf, verbose=False)
            c_hit = bool(c_res and len(c_res[0].boxes) > 0)
            n_hit = bool(n_res and len(n_res[0].boxes) > 0)
            if c_hit and n_hit:
                cand.detected_by = "both"
            elif c_hit:
                cand.detected_by = "combined"
            elif n_hit:
                cand.detected_by = "nightgate"
                saved_by_nightgate[cand.lighting] += 1
            else:
                cand.detected_by = "none"
            split_candidates[sp].append(cand)

    # Pass 3: Apply ~5% empty-negative cap per split
    manifest_rows: list[list[object]] = []
    final_counts = {"train": 0, "val": 0, "test": 0}
    day_counts = {"train": 0, "val": 0, "test": 0}
    night_counts = {"train": 0, "val": 0, "test": 0}
    per_session_final: dict[str, int] = {s.session_id: 0 for s in sessions}
    det_by_counts = collections.Counter()

    for sp in ["train", "val", "test"]:
        cands = split_candidates[sp]
        non_empty = [c for c in cands if c.detected_by != "none"]
        empty = [c for c in cands if c.detected_by == "none"]
        max_empty = int(round((args.empty_ratio / max(1e-6, 1.0 - args.empty_ratio)) * len(non_empty)))
        if len(empty) > max_empty:
            if max_empty > 0:
                keep_idxs = np.linspace(0, len(empty) - 1, max_empty, dtype=int)
                kept_empty = [empty[i] for i in keep_idxs]
            else:
                kept_empty = []
            dropped["empty"] += len(empty) - len(kept_empty)
        else:
            kept_empty = empty

        final_list = sorted(non_empty + kept_empty, key=lambda c: (c.session_id, c.seg_path.name, c.frame_idx))
        for cand in final_list:
            fname = f"{cand.session_id[:8]}_{cand.seg_path.stem}_f{cand.frame_idx:06d}.jpg"
            if not args.dry_run:
                (out_root / "images" / sp / fname).write_bytes(cand.jpeg_bytes)
            manifest_rows.append([
                fname,
                cand.session_id,
                cand.seg_path.name,
                cand.timestamp_s,
                sp,
                cand.blur_score,
                cand.brightness,
                cand.lighting,
                cand.date_str,
                cand.detected_by,
            ])
            final_counts[sp] += 1
            per_session_final[cand.session_id] += 1
            det_by_counts[cand.detected_by] += 1
            if cand.lighting == "night_ir":
                night_counts[sp] += 1
            else:
                day_counts[sp] += 1

    mode_label = "DRY RUN (no images written)" if args.dry_run else "EXTRACTION COMPLETE"
    print(f"\n=== V2 CANDIDATE {mode_label} ===")
    print(f"Settings: interval={args.interval_seconds}s, max_per_session={args.max_per_session}, dedupe_hamming<={args.dedupe_hamming} (window={args.dedupe_window})")
    print("Dropped counts:", dropped)
    print("Saved by nightgate-only (union):", dict(saved_by_nightgate))
    print("Detected_by breakdown:", dict(det_by_counts))
    print("\nPer-session expected/actual frames:")
    for s in sorted(sessions, key=lambda x: (split_map[x.session_id], x.date_str, x.session_id)):
        print(f"  {s.session_id[:12]}...  split={split_map[s.session_id]:<5}  date={s.date_str}  light={s.lighting:<8}  clean_capped={per_session_clean[s.session_id]:>3}  final={per_session_final[s.session_id]:>3}")
    print("\nPer-split summary (provisional):")
    for sp in ["train", "val", "test"]:
        print(f"  {sp:<5}: frames={final_counts[sp]:>4}, day={day_counts[sp]:>4}, night_ir={night_counts[sp]:>4}")
    print(f"  TOTAL: frames={sum(final_counts.values()):>4}, day={sum(day_counts.values()):>4}, night_ir={sum(night_counts.values()):>4}")

    if not args.dry_run:
        groups_csv = out_root / "groups.csv"
        with groups_csv.open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["frame_filename", "session_id", "source_mp4", "timestamp_s", "split", "blur_score", "brightness", "lighting", "date", "detected_by"])
            w.writerows(manifest_rows)
        print(f"Groups CSV: {groups_csv}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
