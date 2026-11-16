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
    const gw = Math.max(4, (this.currentBox.wPct / 100) * GRID_W);
    const gh = Math.max(4, (this.currentBox.hPct / 100) * GRID_H);

    const maxGx = Math.max(0, GRID_W - gw);
    const maxGy = Math.max(0, GRID_H - gh);

    // Stage 1: Coarse search across a wide neighborhood (+-28% of frame)
    let bestGx = prevGx;
    let bestGy = prevGy;
    let bestScore = -1;

    const searchRadiusX = Math.round(GRID_W * 0.28);
    const searchRadiusY = Math.round(GRID_H * 0.28);

    const startX = Math.max(0, Math.round(prevGx - searchRadiusX));
    const endX = Math.min(maxGx, Math.round(prevGx + searchRadiusX));
    const startY = Math.max(0, Math.round(prevGy - searchRadiusY));
    const endY = Math.min(maxGy, Math.round(prevGy + searchRadiusY));

    for (let cy = startY; cy <= endY; cy += 3) {
      for (let cx = startX; cx <= endX; cx += 3) {
        const score = this.scoreCandidate(frameData, cx, cy, gw, gh, prevGx, prevGy);
        if (score > bestScore) {
          bestScore = score;
          bestGx = cx;
          bestGy = cy;
        }
      }
    }

    // Stage 2: Fine 1-pixel search around best coarse position
    const fineStartX = Math.max(0, Math.round(bestGx - 3));
    const fineEndX = Math.min(maxGx, Math.round(bestGx + 3));
    const fineStartY = Math.max(0, Math.round(bestGy - 3));
    const fineEndY = Math.min(maxGy, Math.round(bestGy + 3));

    for (let cy = fineStartY; cy <= fineEndY; cy += 1) {
      for (let cx = fineStartX; cx <= fineEndX; cx += 1) {
        const score = this.scoreCandidate(frameData, cx, cy, gw, gh, prevGx, prevGy);
        if (score > bestScore) {
          bestScore = score;
          bestGx = cx;
          bestGy = cy;
        }
      }
    }

    // If match confidence is very low, target may have left the frame
    if (bestScore < 0.72) {
      this.lostFrames += 1;
      if (this.lostFrames > 14) {
        return null;
      }
      return this.currentBox;
    }

    this.lostFrames = 0;

    // Convert back to percentages and apply deadband + EMA smoothing for zero jitter
    const rawXPct = (bestGx / GRID_W) * 100;
    const rawYPct = (bestGy / GRID_H) * 100;

    const dx = Math.abs(rawXPct - this.currentBox.xPct) < 0.65 ? 0 : rawXPct - this.currentBox.xPct;
    const dy = Math.abs(rawYPct - this.currentBox.yPct) < 0.65 ? 0 : rawYPct - this.currentBox.yPct;

    const alpha = 0.34;
    this.currentBox = {
      ...this.currentBox,
      xPct: Math.max(0, Math.min(100 - this.currentBox.wPct, this.currentBox.xPct + dx * alpha)),
      yPct: Math.max(0, Math.min(100 - this.currentBox.hPct, this.currentBox.yPct + dy * alpha)),
    };

    // Gentle online appearance adaptation when confidence is very high
    if (bestScore > 0.89) {
      const fresh = this.extractFeatureGrid(frameData, bestGx, bestGy, gw, gh);
      const adapt = 0.04;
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
    return similarity - distNorm * 0.035;
  }
}
