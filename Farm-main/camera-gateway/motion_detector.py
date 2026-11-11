"""
Stable motion-only detector (pure OpenCV) para sa kambing/tupa sa camera-gateway.

Pipeline:
  resize -> grayscale -> gain compensation (auto-exposure/ilaw)
  -> blur -> MOG2 (shadow detection ON, shadow pixels tinatanggal)
  -> global-change guard (biglang liwanag/dilim/camera shake = ignore)
  -> morphology -> contour filter (area, solidity)
  -> tracker (confirm hits + miss tolerance + EMA smoothing)

Gamit:
    det = MotionDetector()
    boxes, motion = det.process(frame)     # boxes = [(x, y, w, h), ...] sa original frame size
    frame = det.draw(frame, boxes)
"""
import cv2
import numpy as np


class _Track:
    _next_id = 1

    def __init__(self, box):
        self.id = _Track._next_id
        _Track._next_id += 1
        self.box = np.array(box, dtype=np.float32)  # x, y, w, h (smoothed)
        self.hits = 1
        self.misses = 0
        self.confirmed = False

    @property
    def center(self):
        x, y, w, h = self.box
        return np.array([x + w / 2.0, y + h / 2.0], dtype=np.float32)


def _iou(a, b):
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    ax2, ay2, bx2, by2 = ax1 + aw, ay1 + ah, bx1 + bw, by1 + bh
    iw = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    ih = max(0.0, min(ay2, by2) - max(ay1, by1))
    inter = iw * ih
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0 else 0.0


class MotionDetector:
    def __init__(
        self,
        proc_width=640,            # i-resize para mabilis at mas kaunting noise
        history=500,
        var_threshold=32,          # mas mataas = mas hindi sensitive sa ilaw/noise
        learning_rate=0.003,       # mabagal para hindi "ma-absorb" ang kambing na tumigil sandali
        warmup_frames=60,          # unang frames = i-learn lang ang background
        min_area_ratio=0.0015,     # min na laki ng galaw (ratio ng buong frame)
        max_area_ratio=0.60,       # sobrang laki = hindi kambing (ilaw/camera shake)
        min_solidity=0.35,
        global_change_ratio=0.35,  # kapag >35% ng frame ang "gumalaw" = global light change
        confirm_hits=4,            # ilang sunod-sunod na frame bago ituring na totoo
        max_misses=10,             # ilang frame na "hawak" pa ang box kahit mawala saglit
        smooth=0.35,               # EMA sa box (0..1, mas mababa = mas smooth)
        match_iou=0.05,
        match_dist_ratio=0.15,     # max na layo ng center sa pagitan ng frames (ratio ng width)
        roi=None,                  # optional: list ng (x,y) polygon sa normalized 0..1 coords
    ):
        self.proc_width = proc_width
        self.history = history
        self.var_threshold = var_threshold
        self.learning_rate = learning_rate
        self.warmup_frames = warmup_frames
        self.min_area_ratio = min_area_ratio
        self.max_area_ratio = max_area_ratio
        self.min_solidity = min_solidity
        self.global_change_ratio = global_change_ratio
        self.confirm_hits = confirm_hits
        self.max_misses = max_misses
        self.smooth = smooth
        self.match_iou = match_iou
        self.match_dist_ratio = match_dist_ratio
        self.roi_poly = roi

        self._open_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        self._close_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        self.reset()

    # ------------------------------------------------------------------
    def reset(self):
        self.bg = cv2.createBackgroundSubtractorMOG2(
            history=self.history,
            varThreshold=self.var_threshold,
            detectShadows=True,  # shadow = 127 sa mask -> tatanggalin natin
        )
        self.frame_idx = 0
        self.ref_mean = None
        self.boost_frames = 0
        self.tracks = []
        self._roi_mask = None

    # ------------------------------------------------------------------
    def _prep(self, frame):
        h, w = frame.shape[:2]
        scale = self.proc_width / float(w) if w > self.proc_width else 1.0
        small = cv2.resize(frame, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA) if scale != 1.0 else frame
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY) if small.ndim == 3 else small

        # Gain compensation: pantay ang liwanag kahit nag-auto-exposure ang camera
        mean = float(gray.mean()) + 1e-6
        if self.ref_mean is None:
            self.ref_mean = mean
        gain = float(np.clip(self.ref_mean / mean, 0.7, 1.4))
        if abs(gain - 1.0) > 0.02:
            gray = cv2.convertScaleAbs(gray, alpha=gain)
        # dahan-dahang sundan ang natural na pagbabago ng araw
        self.ref_mean = 0.995 * self.ref_mean + 0.005 * mean

        gray = cv2.GaussianBlur(gray, (7, 7), 0)
        return gray, scale

    def _get_roi_mask(self, shape):
        if self.roi_poly is None:
            return None
        if self._roi_mask is None or self._roi_mask.shape != shape:
            h, w = shape
            pts = np.array([[int(x * w), int(y * h)] for x, y in self.roi_poly], dtype=np.int32)
            m = np.zeros(shape, np.uint8)
            cv2.fillPoly(m, [pts], 255)
            self._roi_mask = m
        return self._roi_mask

    # ------------------------------------------------------------------
    def _detect(self, gray):
        warm = self.frame_idx < self.warmup_frames
        if warm:
            lr = 0.05
        elif self.boost_frames > 0:
            lr = 0.05
            self.boost_frames -= 1
        else:
            lr = self.learning_rate

        fg = self.bg.apply(gray, learningRate=lr)
        if warm:
            return []

        # Tanggalin ang anino (127) -> 255 lang ang totoong galaw
        _, fg = cv2.threshold(fg, 200, 255, cv2.THRESH_BINARY)

        roi = self._get_roi_mask(fg.shape)
        if roi is not None:
            fg = cv2.bitwise_and(fg, roi)

        # Global change guard: biglang ilaw / ulap / camera shake
        ratio = cv2.countNonZero(fg) / float(fg.size)
        if ratio > self.global_change_ratio:
            self.boost_frames = 20  # mabilis mag-relearn ng background
            return []

        fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, self._open_k)   # tanggal speckle/noise
        fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, self._close_k)  # pagdugtungin ang katawan
        fg = cv2.dilate(fg, self._close_k, iterations=1)

        cnts, _ = cv2.findContours(fg, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        total = float(fg.size)
        out = []
        for c in cnts:
            area = cv2.contourArea(c)
            if area < self.min_area_ratio * total or area > self.max_area_ratio * total:
                continue
            hull_area = cv2.contourArea(cv2.convexHull(c))
            if hull_area > 0 and area / hull_area < self.min_solidity:
                continue  # manipis/kalat na hugis = karaniwang ilaw o dahon
            out.append(cv2.boundingRect(c))
        return out

    # ------------------------------------------------------------------
    def _update_tracks(self, dets, width):
        max_dist = self.match_dist_ratio * width
        unmatched = list(range(len(dets)))

        for t in self.tracks:
            best, best_score = None, 0.0
            for i in unmatched:
                d = dets[i]
                iou = _iou(t.box, d)
                c = np.array([d[0] + d[2] / 2.0, d[1] + d[3] / 2.0])
                dist = float(np.linalg.norm(c - t.center))
                if iou >= self.match_iou or dist <= max_dist:
                    score = iou + (1.0 - min(dist / max_dist, 1.0)) * 0.5
                    if score > best_score:
                        best, best_score = i, score
            if best is not None:
                unmatched.remove(best)
                d = np.array(dets[best], dtype=np.float32)
                t.box = (1.0 - self.smooth) * t.box + self.smooth * d  # EMA = smooth
                t.hits += 1
                t.misses = 0
                if t.hits >= self.confirm_hits:
                    t.confirmed = True
            else:
                t.misses += 1
                if not t.confirmed:
                    t.hits = max(0, t.hits - 1)

        for i in unmatched:
            self.tracks.append(_Track(dets[i]))

        self.tracks = [
            t for t in self.tracks
            if t.misses <= (self.max_misses if t.confirmed else 2)
        ]

    # ------------------------------------------------------------------
    def process(self, frame):
        """Return (boxes, motion). boxes = [(x, y, w, h)] sa coords ng original frame."""
        gray, scale = self._prep(frame)
        dets = self._detect(gray)
        self.frame_idx += 1
        self._update_tracks(dets, gray.shape[1])

        inv = 1.0 / scale
        boxes = [
            tuple(int(v * inv) for v in t.box)
            for t in self.tracks if t.confirmed
        ]
        return boxes, len(boxes) > 0

    @staticmethod
    def draw(frame, boxes, color=(0, 255, 0)):
        for x, y, w, h in boxes:
            cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
        return frame
