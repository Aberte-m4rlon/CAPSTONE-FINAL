import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import {
  activeCameraCount,
  authenticateCameraOwner,
  cameraGatewayOwnerId,
  getCameraGatewayState,
  loadCameraCountingOverview,
  loadCameraGateDailyMetrics,
  setCameraCorsHeaders,
  type CameraCountingOverview,
  type CameraGateDailyMetrics,
} from '../../_lib/cameraGateway';
import { loadLiveCameraCount } from '../../_lib/cameraLiveRelay';
import { triggerServerFallbackDetection } from '../../_lib/cameraServerDetector';

interface CachedDbSummary {
  loadedAt: number;
  overview: CameraCountingOverview | null;
  metrics: CameraGateDailyMetrics | null;
}

const summaryCache = new Map<string, CachedDbSummary>();

async function loadCachedSummary(userId: string): Promise<CachedDbSummary> {
  const existing = summaryCache.get(userId);
  if (existing && Date.now() - existing.loadedAt < 2_500) {
    return existing;
  }
  const [overview, metrics] = await Promise.all([
    loadCameraCountingOverview(userId).catch(() => null),
    loadCameraGateDailyMetrics(userId).catch(() => null),
  ]);
  const fresh: CachedDbSummary = { loadedAt: Date.now(), overview, metrics };
  summaryCache.set(userId, fresh);
  return fresh;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;
  const targetOwnerId = cameraGatewayOwnerId() || userId;

  const gatewayState = getCameraGatewayState();
  const fallbackPromise = triggerServerFallbackDetection({ clientPoll: true });
  if (!gatewayState.serverCount && Date.now() - (gatewayState.lastGatewayNonEmptyAt || 0) > 3_000) {
    await Promise.race([fallbackPromise, new Promise((resolve) => setTimeout(resolve, 1_200))]);
  }

  let count = activeCameraCount();
  if (!count) {
    count = await loadLiveCameraCount(targetOwnerId);
  }
  if (!count) {
    res.status(503).json({ error: 'Camera count is not available.' });
    return;
  }

  try {
    const state = getCameraGatewayState();
    const shouldHydrateFromDb = !state.activeSession && process.env.VERCEL === '1';
    const cached = shouldHydrateFromDb ? await loadCachedSummary(targetOwnerId) : null;
    const metrics = cached?.metrics ?? state.inMemoryDailyMetrics;
    const session = cached?.overview?.active_session ?? state.activeSession;

    const entries = Math.max(metrics.entry_count || 0, session?.entered_total || 0, count.entries_total || 0);
    const goats = Math.max(metrics.goat_entry_count || 0, session?.entered_goats || 0, count.goat_entries_total || 0);
    const sheep = Math.max(metrics.sheep_entry_count || 0, session?.entered_sheep || 0, count.sheep_entries_total || 0);

    res.status(200).json({
      ...count,
      entries_total: entries,
      exits_total: Math.max(metrics.exit_count || 0, session?.exited_total || 0, count.exits_total || 0),
      goat_entries_total: goats,
      goat_exits_total: Math.max(metrics.goat_exit_count || 0, session?.exited_goats || 0, count.goat_exits_total || 0),
      sheep_entries_total: sheep,
      sheep_exits_total: Math.max(metrics.sheep_exit_count || 0, session?.exited_sheep || 0, count.sheep_exits_total || 0),
      recent_crossings: (metrics.recent_crossings || []).slice(0, 20),
      active_session: session ? {
        ...session,
        entered_total: entries,
        inside_total: Math.max(0, entries - (session.exited_total || 0)),
        missing_total: Math.max(0, session.required_total - entries),
      } : null,
    });
  } catch (error) {
    console.error('Could not load database-backed camera gate counts.', error);
    res.status(503).json({ error: 'Hindi makuha ang na-save na bilang ng pagpasok at paglabas.' });
  }
}
