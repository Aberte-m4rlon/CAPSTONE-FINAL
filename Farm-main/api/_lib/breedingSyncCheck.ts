export interface DueBreedingCandidate {
  id: string;
  user_id: string;
  animal_id: string;
  expected_kidding_date: string | null;
  status?: string | null;
  actual_kidding_date?: string | null;
  archived_at?: string | null;
}

export interface ActiveBreedingAlertRow {
  breeding_id: string;
  user_id: string;
  expected_due_date: string | null;
  active: boolean;
}

export interface UnreadDueNotificationRow {
  id: string;
  user_id: string;
  related_id: string | null;
}

/** Return the current YYYY-MM-DD calendar date in Asia/Manila timezone. */
export function manilaTodayIso(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Determine whether sync_breeding_due_alerts() has genuine state transitions to perform.
 * Prevents calling the RPC on no-op loads/ticks that would otherwise rewrite read notifications.
 */
export function needsBreedingDueSync(input: {
  todayManila: string;
  dueBreedings: DueBreedingCandidate[];
  activeAlerts: ActiveBreedingAlertRow[];
  unreadDueNotifications: UnreadDueNotificationRow[];
  archivedAnimalIds?: Set<string>;
  birthBreedingIds?: Set<string>;
  soldAnimalKeys?: Set<string>;
}): boolean {
  const archivedIds = input.archivedAnimalIds ?? new Set<string>();
  const birthIds = input.birthBreedingIds ?? new Set<string>();
  const soldKeys = input.soldAnimalKeys ?? new Set<string>();

  const eligibleMap = new Map<string, string>();
  for (const row of input.dueBreedings) {
    if (row.status && row.status !== 'Pregnant') continue;
    if (row.actual_kidding_date || row.archived_at) continue;
    if (!row.expected_kidding_date || row.expected_kidding_date > input.todayManila) continue;
    if (archivedIds.has(row.animal_id)) continue;
    if (birthIds.has(row.id) || soldKeys.has(`${row.user_id}:${row.animal_id}`)) continue;
    eligibleMap.set(row.id, row.expected_kidding_date);
  }

  const activeMap = new Map<string, string | null>();
  for (const alert of input.activeAlerts) {
    if (alert.active) activeMap.set(alert.breeding_id, alert.expected_due_date);
  }

  for (const [breedingId, expectedDate] of eligibleMap) {
    if (!activeMap.has(breedingId) || activeMap.get(breedingId) !== expectedDate) {
      return true;
    }
  }

  for (const breedingId of activeMap.keys()) {
    if (!eligibleMap.has(breedingId)) {
      return true;
    }
  }

  for (const notif of input.unreadDueNotifications) {
    if (!notif.related_id || !activeMap.has(notif.related_id)) {
      return true;
    }
  }

  return false;
}
