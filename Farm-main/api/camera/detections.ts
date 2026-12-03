import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import {
  activeCameraCount,
  authenticateCameraOwner,
  getCameraGatewayState,
  loadCameraGateDailyMetrics,
  setCameraCorsHeaders,
} from '../_lib/cameraGateway';
import { triggerServerFallbackDetection } from '../_lib/cameraServerDetector';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;
  const gatewayState = getCameraGatewayState();
  const fallbackPromise = triggerServerFallbackDetection({ clientPoll: true });
  if (!gatewayState.serverCount && Date.now() - (gatewayState.lastGatewayNonEmptyAt || 0) > 3_000) {
    await Promise.race([fallbackPromise, new Promise((resolve) => setTimeout(resolve, 1_200))]);
  }
  const count = activeCameraCount();
  if (!count) {
    res.status(503).json({ error: 'Camera count is not available.' });
    return;
  }
  try {
    const state = getCameraGatewayState();
    const metrics = state.inMemoryDailyMetrics;
    const session = state.activeSession;
    const dailyEntries = Math.max(metrics.entry_count || 0, count.entries_total || 0);
    const dailyExits = Math.max(metrics.exit_count || 0, count.exits_total || 0);
    const dailyGoatEntries = Math.max(metrics.goat_entry_count || 0, count.goat_entries_total || 0);
    const dailyGoatExits = Math.max(metrics.goat_exit_count || 0, count.goat_exits_total || 0);
    const dailySheepEntries = Math.max(metrics.sheep_entry_count || 0, count.sheep_entries_total || 0);
    const dailySheepExits = Math.max(metrics.sheep_exit_count || 0, count.sheep_exits_total || 0);

    res.status(200).json({
      ...count,
      entries_total: session ? session.entered_total : dailyEntries,
      exits_total: session ? (session.exit_event_count || 0) : dailyExits,
      goat_entries_total: session ? session.entered_goats : dailyGoatEntries,
      goat_exits_total: session ? 0 : dailyGoatExits,
      sheep_entries_total: session ? session.entered_sheep : dailySheepEntries,
      sheep_exits_total: session ? 0 : dailySheepExits,
      recent_crossings: (metrics.recent_crossings || []).slice(0, 20),
      active_session: session ? {
        ...session,
        missing_total: Math.max(0, session.required_total - session.inside_total),
      } : null,
    });
  } catch (error) {
    console.error('Could not load database-backed camera gate counts.', error);
    res.status(503).json({ error: 'Hindi makuha ang na-save na bilang ng pagpasok at paglabas.' });
  }
}
