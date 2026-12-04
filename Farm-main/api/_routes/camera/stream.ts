import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import {
  CAMERA_STREAM_BOUNDARY,
  authenticateCameraOwner,
  cameraGatewayOwnerId,
  getCameraGatewayState,
  setCameraCorsHeaders,
} from '../../_lib/cameraGateway';
import { fetchLiveCameraFrame } from '../../_lib/cameraLiveRelay';

const VERCEL_STREAM_CHUNK_MAX_MS = 48_000;
const RELAY_POLL_INTERVAL_MS = 350;

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;
  const targetOwnerId = cameraGatewayOwnerId() || userId;
  const state = getCameraGatewayState();
  if (state.activeStreams >= 5) {
    res.status(429).json({ error: 'Camera stream capacity is full.' });
    return;
  }
  state.activeStreams += 1;

  // Disable Nagle's algorithm so every JPEG frame flushes immediately over TCP
  res.socket?.setNoDelay?.(true);

  res.statusCode = 200;
  res.setHeader('Content-Type', `multipart/x-mixed-replace; boundary=${CAMERA_STREAM_BOUNDARY}`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let lastSequence = -1;
  let lastRelayEtag: string | null = null;
  let relayPolling = false;
  let closed = false;
  let released = false;
  let lastWriteAt = Date.now();
  let waitingDrain = false;
  const isVercel = process.env.VERCEL === '1';

  const writeJpegFrame = (frame: Buffer) => {
    if (closed || res.writableEnded || res.writableNeedDrain || waitingDrain) return;
    try {
      const header = Buffer.from(`--${CAMERA_STREAM_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
      const packet = Buffer.concat([header, frame, Buffer.from('\r\n')]);
      lastWriteAt = Date.now();
      const ok = res.write(packet);
      if (!ok && typeof res.once === 'function') {
        waitingDrain = true;
        res.once('drain', () => {
          waitingDrain = false;
          writeNextFrame();
        });
      }
    } catch {
      close();
      if (!res.writableEnded) res.end();
    }
  };

  const writeNextFrame = () => {
    if (closed || res.writableEnded || res.writableNeedDrain || waitingDrain) return;
    const frame = state.frame;
    const now = Date.now();
    if (!frame || now - state.receivedAt > 12_000 || state.sequence === lastSequence) {
      return;
    }
    lastSequence = state.sequence;
    writeJpegFrame(frame);
  };

  const pollRelayFrame = async () => {
    if (closed || res.writableEnded || waitingDrain || relayPolling) return;
    const hasFreshRam = Boolean(state.frame && Date.now() - state.receivedAt <= 5_000);
    if (hasFreshRam) return;
    relayPolling = true;
    try {
      const result = await fetchLiveCameraFrame(targetOwnerId, lastRelayEtag);
      if (closed || res.writableEnded) return;
      if (result.status === 'fresh') {
        lastRelayEtag = result.etag;
        writeJpegFrame(result.frame);
      }
    } finally {
      relayPolling = false;
    }
  };

  let finishResolve: (() => void) | null = null;
  const keepaliveTimer = setInterval(() => {
    if (closed || res.writableEnded || res.writableNeedDrain || waitingDrain) return;
    const now = Date.now();
    if (now - lastWriteAt >= 2_500) {
      lastWriteAt = now;
      try {
        res.write(Buffer.from(': keepalive\r\n\r\n'));
      } catch {
        close();
        if (!res.writableEnded) res.end();
      }
    }
  }, 1_000);

  const relayTimer = setInterval(() => {
    void pollRelayFrame();
  }, RELAY_POLL_INTERVAL_MS);

  const chunkTimer = isVercel
    ? setTimeout(() => {
        if (closed || res.writableEnded) return;
        try {
          res.write(Buffer.from(`--${CAMERA_STREAM_BOUNDARY}--\r\n`));
        } catch {
          // Ignore write errors during shutdown
        }
        close();
        if (!res.writableEnded) res.end();
      }, VERCEL_STREAM_CHUNK_MAX_MS)
    : null;

  const close = () => {
    if (released) return;
    released = true;
    closed = true;
    state.frameListeners.delete(writeNextFrame);
    state.activeStreams = Math.max(0, state.activeStreams - 1);
    clearInterval(keepaliveTimer);
    clearInterval(relayTimer);
    if (chunkTimer) clearTimeout(chunkTimer);
    finishResolve?.();
  };

  state.frameListeners.add(writeNextFrame);
  res.on('close', close);
  res.on('finish', close);
  writeNextFrame();
  void pollRelayFrame();
  await new Promise<void>((resolve) => {
    finishResolve = resolve;
    res.on('close', resolve);
    res.on('finish', resolve);
  });
}
