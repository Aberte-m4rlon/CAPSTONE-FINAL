import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import {
  activeCameraCount,
  authenticateCameraOwner,
  cameraGatewayOwnerId,
  clampCountingProgress,
  getCameraGatewayState,
  loadCameraCountingOverview,
  loadCameraGateDailyMetrics,
  loadOwnedActiveAnimalCounts,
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
    const [cached, owned] = await Promise.all([
      shouldHydrateFromDb ? loadCachedSummary(targetOwnerId) : Promise.resolve(null),
      loadOwnedActiveAnimalCounts(targetOwnerId),
    ]);
    const metrics = cached?.metrics ?? state.inMemoryDailyMetrics;
    const rawSession = cached?.overview?.active_session ?? state.activeSession;
    const session = rawSession ? clampCountingProgress(rawSession, owned.total) : null;

    const totalCap = session?.required_total && session.required_total > 0 ? session.required_total : owned.total;
    const goatCap = session?.required_goats && session.required_goats > 0
      ? session.required_goats
      : (owned.goats > 0 ? owned.goats : totalCap);
    const sheepCap = session?.required_sheep && session.required_sheep > 0
      ? session.required_sheep
      : (owned.sheep > 0 ? owned.sheep : totalCap);

    const rawEntries = Math.max(metrics.entry_count || 0, session?.entered_total || 0, count.entries_total || 0);
    const rawGoats = Math.max(metrics.goat_entry_count || 0, session?.entered_goats || 0, count.goat_entries_total || 0);
    const rawSheep = Math.max(metrics.sheep_entry_count || 0, session?.entered_sheep || 0, count.sheep_entries_total || 0);

    const entries = totalCap > 0 ? Math.min(rawEntries, totalCap) : rawEntries;
    const goats = goatCap > 0 ? Math.min(rawGoats, goatCap, entries || goatCap) : rawGoats;
    const sheep = sheepCap > 0 ? Math.min(rawSheep, sheepCap, entries || sheepCap) : rawSheep;

    res.status(200).json({
      ...count,
      entries_total: entries,
      exits_total: Math.max(metrics.exit_count || 0, session?.exit_event_count || 0, count.exits_total || 0),
      goat_entries_total: goats,
      goat_exits_total: Math.max(metrics.goat_exit_count || 0, count.goat_exits_total || 0),
      sheep_entries_total: sheep,
      sheep_exits_total: Math.max(metrics.sheep_exit_count || 0, count.sheep_exits_total || 0),
      recent_crossings: (metrics.recent_crossings || []).slice(0, 20),
      active_session: session ? {
        ...session,
        entered_total: entries,
        inside_total: totalCap > 0 ? Math.min(Math.max(session.inside_total, entries), totalCap) : session.inside_total,
        missing_total: totalCap > 0 ? Math.max(0, totalCap - Math.min(Math.max(session.inside_total, entries), totalCap)) : Math.max(0, session.required_total - entries),
      } : null,
    });
  } catch (error) {
    console.error('Could not load database-backed camera gate counts.', error);
    res.status(503).json({ error: 'Hindi makuha ang na-save na bilang ng pagpasok at paglabas.' });
  }
}
