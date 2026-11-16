/**
 * Real-Time Client-Side Animal Bounding Box Tracker
 * Runs at ~15–20 FPS on a compact offscreen canvas (<1ms/frame) so the bounding box
 * follows the goat or sheep smoothly and stably anywhere in the camera frame.
 */

export interface TrackedBox {
  species: string;
  label: string;
  riskLevel?: 'NORMAL' | 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK' | 'EMERGENCY';
  confidence: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

const GRID_W = 160;
const GRID_H = 120;
const SAMPLE_COLS = 8;
const SAMPLE_ROWS = 8;

export class LiveAnimalTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private template: Float32Array | null = null;
  private currentBox: TrackedBox | null = null;
  private lostFrames = 0;
  private prevSampleLuma: Float32Array | null = null;
  private prevMeanLuma = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = GRID_W;
    this.canvas.height = GRID_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  public reset(): void {
    this.template = null;
    this.currentBox = null;
    this.lostFrames = 0;
    this.prevSampleLuma = null;
    this.prevMeanLuma = 0;
  }

  /**
   * Measure global illumination delta & outer-frame background motion so movement
   * screening distinguishes camera shake / shadows from actual animal motion.
   */
  public sampleMotionEnvironment(video: HTMLVideoElement): {
    cameraShakeLikely: boolean;
    lightingShiftLikely: boolean;
    backgroundMotion: number;
    lumaDelta: number;
  } {
    if (!this.ctx || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) {
      return { cameraShakeLikely: false, lightingShiftLikely: false, backgroundMotion: 0, lumaDelta: 0 };
    }
    this.ctx.drawImage(video, 0, 0, GRID_W, GRID_H);
    const data = this.ctx.getImageData(0, 0, GRID_W, GRID_H).data;
    const step = 4;
    const cols = Math.floor(GRID_W / step);
    const rows = Math.floor(GRID_H / step);
    const luma = new Float32Array(cols * rows);
    let sum = 0;
    let idx = 0;
    for (let r = 0; r < rows; r += 1) {
      const py = r * step;
      for (let c = 0; c < cols; c += 1) {
        const px = c * step;
        const off = (py * GRID_W + px) * 4;
        const lum = 0.2126 * data[off] + 0.7152 * data[off + 1] + 0.0722 * data[off + 2];
        luma[idx++] = lum;
        sum += lum;
      }
    }
    const meanLuma = sum / Math.max(1, luma.length);
    if (!this.prevSampleLuma) {
      this.prevSampleLuma = luma;
      this.prevMeanLuma = meanLuma;
      return { cameraShakeLikely: false, lightingShiftLikely: false, backgroundMotion: 0, lumaDelta: 0 };
    }

    const lumaDelta = Math.abs(meanLuma - this.prevMeanLuma);
    const shift = meanLuma - this.prevMeanLuma;
    let borderDiff = 0;
    let borderCount = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (r < 3 || r >= rows - 3 || c < 4 || c >= cols - 4) {
          const i = r * cols + c;
          borderDiff += Math.abs(luma[i] - shift - this.prevSampleLuma[i]);
          borderCount += 1;
        }
      }
    }
    const backgroundMotion = borderDiff / Math.max(1, borderCount);
    this.prevSampleLuma = luma;
    this.prevMeanLuma = meanLuma;
    return {
      cameraShakeLikely: backgroundMotion > 14,
      lightingShiftLikely: lumaDelta > 10,
      backgroundMotion,
      lumaDelta,
    };
  }

  public isActive(): boolean {
    return this.template !== null && this.currentBox !== null;
  }

  public getCurrentBox(): TrackedBox | null {
    return this.currentBox ? { ...this.currentBox } : null;
  }

  /**
   * Lock onto an initial bounding box detected by the AI model on the given video element.
   */
  public initFromVideo(video: HTMLVideoElement, box: TrackedBox): void {
    if (!this.ctx || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return;
    this.ctx.drawImage(video, 0, 0, GRID_W, GRID_H);
    const frameData = this.ctx.getImageData(0, 0, GRID_W, GRID_H).data;

    const gx = (box.xPct / 100) * GRID_W;
    const gy = (box.yPct / 100) * GRID_H;
    const gw = Math.max(4, (box.wPct / 100) * GRID_W);
    const gh = Math.max(4, (box.hPct / 100) * GRID_H);

    this.template = this.extractFeatureGrid(frameData, gx, gy, gw, gh);
    this.currentBox = { ...box };
    this.lostFrames = 0;
  }

  /**
   * Update bounding box position from the latest live video frame.
   * Returns the smoothed TrackedBox or null if target left the frame.
   */
  public updateFromVideo(video: HTMLVideoElement): TrackedBox | null {
    if (!this.ctx || !this.template || !this.currentBox) return null;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) {
      return this.currentBox;
    }

    this.ctx.drawImage(video, 0, 0, GRID_W, GRID_H);
    const frameData = this.ctx.getImageData(0, 0, GRID_W, GRID_H).data;

    const prevGx = (this.currentBox.xPct / 100) * GRID_W;
    const prevGy = (this.currentBox.yPct / 100) * GRID_H;
    const prevGw = Math.max(4, (this.currentBox.wPct / 100) * GRID_W);
    const prevGh = Math.max(4, (this.currentBox.hPct / 100) * GRID_H);

    const maxGx = Math.max(0, GRID_W - prevGw);
    const maxGy = Math.max(0, GRID_H - prevGh);

    // Stage 1: Wide coarse search (+-36% of frame) to follow fast animal movement
    let bestGx = prevGx;
    let bestGy = prevGy;
    let bestGw = prevGw;
    let bestGh = prevGh;
    let bestScore = -1;

    const searchRadiusX = Math.round(GRID_W * 0.36);
    const searchRadiusY = Math.round(GRID_H * 0.36);

    const startX = Math.max(0, Math.round(prevGx - searchRadiusX));
    const endX = Math.min(maxGx, Math.round(prevGx + searchRadiusX));
    const startY = Math.max(0, Math.round(prevGy - searchRadiusY));
    const endY = Math.min(maxGy, Math.round(prevGy + searchRadiusY));

    for (let cy = startY; cy <= endY; cy += 3) {
      for (let cx = startX; cx <= endX; cx += 3) {
        const score = this.scoreCandidate(frameData, cx, cy, prevGw, prevGh, prevGx, prevGy);
        if (score > bestScore) {
          bestScore = score;
          bestGx = cx;
          bestGy = cy;
        }
      }
    }

    // Stage 2: Fine 1-pixel position search around best coarse match
    const fineStartX = Math.max(0, Math.round(bestGx - 3));
    const fineEndX = Math.min(maxGx, Math.round(bestGx + 3));
    const fineStartY = Math.max(0, Math.round(bestGy - 3));
    const fineEndY = Math.min(maxGy, Math.round(bestGy + 3));

    for (let cy = fineStartY; cy <= fineEndY; cy += 1) {
      for (let cx = fineStartX; cx <= fineEndX; cx += 1) {
        const score = this.scoreCandidate(frameData, cx, cy, prevGw, prevGh, prevGx, prevGy);
        if (score > bestScore) {
          bestScore = score;
          bestGx = cx;
          bestGy = cy;
        }
      }
    }

    // Stage 3: Multi-scale search so box shrinks when camera moves away & grows when closer
    const centerX = bestGx + prevGw / 2;
    const centerY = bestGy + prevGh / 2;
    const minDimW = GRID_W * 0.06;
    const maxDimW = GRID_W * 0.72;
    const minDimH = GRID_H * 0.06;
    const maxDimH = GRID_H * 0.72;
    const scales = [0.84, 0.92, 1.0, 1.09, 1.18];

    let bestScaleScore = bestScore;
    for (const s of scales) {
      if (s === 1.0) continue;
      const candW = Math.min(maxDimW, Math.max(minDimW, prevGw * s));
      const candH = Math.min(maxDimH, Math.max(minDimH, prevGh * s));
      const candX = Math.max(0, Math.min(GRID_W - candW, centerX - candW / 2));
      const candY = Math.max(0, Math.min(GRID_H - candH, centerY - candH / 2));
      const rawScore = this.scoreCandidate(frameData, candX, candY, candW, candH, prevGx, prevGy);
      // Small regularization so scale only shifts when it genuinely improves head fit
      const scaleScore = rawScore - Math.abs(s - 1) * 0.012;
      if (scaleScore > bestScaleScore) {
        bestScaleScore = scaleScore;
        bestScore = rawScore;
        bestGx = candX;
        bestGy = candY;
        bestGw = candW;
        bestGh = candH;
      }
    }

    // Handle temporary occlusion gracefully before resetting internal track
    if (bestScore < 0.71) {
      this.lostFrames += 1;
      if (this.lostFrames >= 12) {
        return null;
      }
      return this.currentBox;
    }

    this.lostFrames = 0;

    // Convert back to percentages and apply adaptive EMA smoothing (fast on quick motion, steady when still)
    const rawXPct = (bestGx / GRID_W) * 100;
    const rawYPct = (bestGy / GRID_H) * 100;
    const rawWPct = (bestGw / GRID_W) * 100;
    const rawHPct = (bestGh / GRID_H) * 100;

    const dxRaw = rawXPct - this.currentBox.xPct;
    const dyRaw = rawYPct - this.currentBox.yPct;
    const dwRaw = rawWPct - this.currentBox.wPct;
    const dhRaw = rawHPct - this.currentBox.hPct;

    const moveMag = Math.hypot(dxRaw, dyRaw);
    const dx = Math.abs(dxRaw) < 0.35 ? 0 : dxRaw;
    const dy = Math.abs(dyRaw) < 0.35 ? 0 : dyRaw;
    const dw = Math.abs(dwRaw) < 0.35 ? 0 : dwRaw;
    const dh = Math.abs(dhRaw) < 0.35 ? 0 : dhRaw;

    const posAlpha = Math.min(0.84, 0.38 + moveMag * 0.045);
    const sizeAlpha = 0.36;

    const nextW = Math.max(6, Math.min(72, this.currentBox.wPct + dw * sizeAlpha));
    const nextH = Math.max(6, Math.min(72, this.currentBox.hPct + dh * sizeAlpha));

    this.currentBox = {
      ...this.currentBox,
      xPct: Math.max(0, Math.min(100 - nextW, this.currentBox.xPct + dx * posAlpha)),
      yPct: Math.max(0, Math.min(100 - nextH, this.currentBox.yPct + dy * posAlpha)),
      wPct: nextW,
      hPct: nextH,
    };

    // Gentle online appearance adaptation when confidence is high
    if (bestScore > 0.88) {
      const fresh = this.extractFeatureGrid(frameData, bestGx, bestGy, bestGw, bestGh);
      const adapt = 0.06;
      for (let i = 0; i < this.template.length; i += 1) {
        this.template[i] = this.template[i] * (1 - adapt) + fresh[i] * adapt;
      }
    }

    return { ...this.currentBox };
  }

  private extractFeatureGrid(
    frameData: Uint8ClampedArray,
    gx: number,
    gy: number,
    gw: number,
    gh: number,
  ): Float32Array {
    const out = new Float32Array(SAMPLE_COLS * SAMPLE_ROWS * 3);
    // Inset by 5% to preserve tight head/face features without background edges
    const insetX = gx + gw * 0.05;
    const insetY = gy + gh * 0.05;
    const innerW = gw * 0.9;
    const innerH = gh * 0.9;

    let idx = 0;
    for (let r = 0; r < SAMPLE_ROWS; r += 1) {
      const py = Math.min(GRID_H - 1, Math.max(0, Math.round(insetY + ((r + 0.5) / SAMPLE_ROWS) * innerH)));
      for (let c = 0; c < SAMPLE_COLS; c += 1) {
        const px = Math.min(GRID_W - 1, Math.max(0, Math.round(insetX + ((c + 0.5) / SAMPLE_COLS) * innerW)));
        const pOffset = (py * GRID_W + px) * 4;
        out[idx++] = frameData[pOffset];
        out[idx++] = frameData[pOffset + 1];
        out[idx++] = frameData[pOffset + 2];
      }
    }
    return out;
  }

  private scoreCandidate(
    frameData: Uint8ClampedArray,
    gx: number,
    gy: number,
    gw: number,
    gh: number,
    prevGx: number,
    prevGy: number,
  ): number {
    if (!this.template) return 0;

    const insetX = gx + gw * 0.05;
    const insetY = gy + gh * 0.05;
    const innerW = gw * 0.9;
    const innerH = gh * 0.9;

    let sad = 0;
    let idx = 0;
    for (let r = 0; r < SAMPLE_ROWS; r += 1) {
      const py = Math.min(GRID_H - 1, Math.max(0, Math.round(insetY + ((r + 0.5) / SAMPLE_ROWS) * innerH)));
      for (let c = 0; c < SAMPLE_COLS; c += 1) {
        const px = Math.min(GRID_W - 1, Math.max(0, Math.round(insetX + ((c + 0.5) / SAMPLE_COLS) * innerW)));
        const pOffset = (py * GRID_W + px) * 4;
        sad += Math.abs(frameData[pOffset] - this.template[idx++]);
        sad += Math.abs(frameData[pOffset + 1] - this.template[idx++]);
        sad += Math.abs(frameData[pOffset + 2] - this.template[idx++]);
      }
    }

    const similarity = 1 - sad / (SAMPLE_COLS * SAMPLE_ROWS * 3 * 255);
    // Tiny stability bias toward previous location to prevent micro-jitter when stationary
    const distNorm = (Math.abs(gx - prevGx) + Math.abs(gy - prevGy)) / (GRID_W + GRID_H);
    return similarity - distNorm * 0.018;
  }
}
