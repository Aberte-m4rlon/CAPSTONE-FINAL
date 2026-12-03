import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import {
  CAMERA_STREAM_BOUNDARY,
  authenticateCameraOwner,
  getCameraGatewayState,
  setCameraCorsHeaders,
} from '../_lib/cameraGateway';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;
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
  let closed = false;
  let released = false;
  let lastWriteAt = Date.now();
  let waitingDrain = false;

  const writeNextFrame = () => {
    // Drop intermediate frames when a slow connection cannot drain the last
    // write. Otherwise Node queues old JPEGs and the viewer watches the camera
    // catch up in slow motion instead of seeing the newest frame.
    if (closed || res.writableEnded || res.writableNeedDrain || waitingDrain) return;
    const frame = state.frame;
    const now = Date.now();
    if (!frame || now - state.receivedAt > 12_000 || state.sequence === lastSequence) {
      return;
    }
    try {
      const header = Buffer.from(`--${CAMERA_STREAM_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
      const packet = Buffer.concat([header, frame, Buffer.from('\r\n')]);
      lastSequence = state.sequence;
      lastWriteAt = now;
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

  const close = () => {
    if (released) return;
    released = true;
    closed = true;
    state.frameListeners.delete(writeNextFrame);
    state.activeStreams = Math.max(0, state.activeStreams - 1);
    clearInterval(keepaliveTimer);
  };

  state.frameListeners.add(writeNextFrame);
  res.on('close', close);
  res.on('finish', close);
  writeNextFrame();
  await new Promise<void>((resolve) => {
    res.on('close', resolve);
    res.on('finish', resolve);
  });
}
