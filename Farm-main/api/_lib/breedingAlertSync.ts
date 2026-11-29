import {
  manilaTodayIso,
  needsBreedingDueSync,
  type ActiveBreedingAlertRow,
  type DueBreedingCandidate,
  type UnreadDueNotificationRow,
} from './breedingSyncCheck';

export { manilaTodayIso, needsBreedingDueSync };

async function fetchRestJson<T>(url: string, serviceRoleKey: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Breeding preflight query failed with HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

/** Run sync_breeding_due_alerts RPC only when breeding alerts or unread due notifications need transition. */
export async function syncBreedingDueAlertsIfNeeded(
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<{ synced: boolean; reason: string }> {
  const base = supabaseUrl.replace(/\/+$/, '');
  const todayManila = manilaTodayIso();

  const [dueBreedings, archivedAnimals, activeAlerts, unreadDueNotifications, birthEvents, animalSales] = await Promise.all([
    fetchRestJson<DueBreedingCandidate[]>(
      `${base}/rest/v1/breeding_records?select=id,user_id,animal_id,expected_kidding_date,status,actual_kidding_date,archived_at&status=eq.Pregnant&actual_kidding_date=is.null&archived_at=is.null&expected_kidding_date=not.is.null&expected_kidding_date=lte.${encodeURIComponent(todayManila)}`,
      serviceRoleKey
    ),
    fetchRestJson<Array<{ id: string }>>(
      `${base}/rest/v1/animals?select=id&or=(archived.eq.true,archived_at.not.is.null)`,
      serviceRoleKey
    ),
    fetchRestJson<ActiveBreedingAlertRow[]>(
      `${base}/rest/v1/breeding_due_alerts?select=breeding_id,user_id,expected_due_date,active&active=eq.true`,
      serviceRoleKey
    ),
    fetchRestJson<UnreadDueNotificationRow[]>(
      `${base}/rest/v1/notifications?select=id,user_id,related_id&type=eq.Breeding&related_type=eq.breeding&event_key=like.breeding_due%25&or=(read.eq.false,is_read.eq.false,read.is.null,is_read.is.null)`,
      serviceRoleKey
    ),
    fetchRestJson<Array<{ breeding_id: string | null }>>(
      `${base}/rest/v1/breeding_birth_events?select=breeding_id&breeding_id=not.is.null`,
      serviceRoleKey
    ),
    fetchRestJson<Array<{ user_id: string; animal_id: string }>>(
      `${base}/rest/v1/animal_sales?select=user_id,animal_id`,
      serviceRoleKey
    ),
  ]);

  const archivedAnimalIds = new Set(archivedAnimals.map((a) => a.id));
  const birthBreedingIds = new Set(birthEvents.map((b) => b.breeding_id).filter((v): v is string => Boolean(v)));
  const soldAnimalKeys = new Set(animalSales.map((s) => `${s.user_id}:${s.animal_id}`));

  if (
    !needsBreedingDueSync({
      todayManila,
      dueBreedings,
      activeAlerts,
      unreadDueNotifications,
      archivedAnimalIds,
      birthBreedingIds,
      soldAnimalKeys,
    })
  ) {
    return { synced: false, reason: 'noop' };
  }

  const rpcResponse = await fetch(`${base}/rest/v1/rpc/sync_breeding_due_alerts`, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(15_000),
  });
  if (!rpcResponse.ok) {
    throw new Error(`Breeding due-alert sync returned HTTP ${rpcResponse.status}.`);
  }
  return { synced: true, reason: 'state_transition' };
}
