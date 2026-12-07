import { supabase } from './supabase';
import {
  manilaTodayIso,
  needsBreedingDueSync,
  type ActiveBreedingAlertRow,
  type DueBreedingCandidate,
  type UnreadDueNotificationRow,
} from './breedingWorkflow';

/**
 * Sync the current farmer's breeding due alerts via RPC only when a due pregnancy,
 * active alert, or unread breeding_due notification needs a state transition.
 */
export async function syncUserBreedingDueAlertsIfNeeded(userId: string): Promise<{ error: { message: string } | null }> {
  const todayManila = manilaTodayIso();
  const [
    dueBreedingsRes,
    archivedAnimalsRes,
    activeAlertsRes,
    unreadNotifsRes,
    birthEventsRes,
    salesRes,
  ] = await Promise.all([
    supabase
      .from('breeding_records')
      .select('id,user_id,animal_id,expected_kidding_date,status,actual_kidding_date,archived_at')
      .eq('user_id', userId)
      .eq('status', 'Pregnant')
      .is('actual_kidding_date', null)
      .is('archived_at', null)
      .not('expected_kidding_date', 'is', null)
      .lte('expected_kidding_date', todayManila),
    supabase
      .from('animals')
      .select('id')
      .eq('user_id', userId)
      .or('archived.eq.true,archived_at.not.is.null,status.eq.Deceased,status.eq.Sold,is_sold.eq.true'),
    supabase
      .from('breeding_due_alerts')
      .select('breeding_id,user_id,expected_due_date,active')
      .eq('user_id', userId)
      .eq('active', true),
    supabase
      .from('notifications')
      .select('id,user_id,related_id')
      .eq('user_id', userId)
      .eq('type', 'Breeding')
      .eq('related_type', 'breeding')
      .like('event_key', 'breeding_due:%')
      .or('read.eq.false,is_read.eq.false,read.is.null,is_read.is.null'),
    supabase
      .from('breeding_birth_events')
      .select('breeding_id')
      .eq('user_id', userId)
      .not('breeding_id', 'is', null),
    supabase
      .from('animal_sales')
      .select('user_id,animal_id')
      .eq('user_id', userId),
  ]);

  if (
    dueBreedingsRes.error ||
    archivedAnimalsRes.error ||
    activeAlertsRes.error ||
    unreadNotifsRes.error ||
    birthEventsRes.error ||
    salesRes.error
  ) {
    return { error: null };
  }

  const archivedAnimalIds = new Set((archivedAnimalsRes.data ?? []).map((a) => String(a.id)));
  const birthBreedingIds = new Set(
    (birthEventsRes.data ?? [])
      .map((b) => b.breeding_id)
      .filter((v): v is string => Boolean(v)),
  );
  const soldAnimalKeys = new Set((salesRes.data ?? []).map((s) => `${s.user_id}:${s.animal_id}`));

  const shouldSync = needsBreedingDueSync({
    todayManila,
    dueBreedings: (dueBreedingsRes.data ?? []) as DueBreedingCandidate[],
    activeAlerts: (activeAlertsRes.data ?? []) as ActiveBreedingAlertRow[],
    unreadDueNotifications: (unreadNotifsRes.data ?? []) as UnreadDueNotificationRow[],
    archivedAnimalIds,
    birthBreedingIds,
    soldAnimalKeys,
  });

  if (!shouldSync) {
    return { error: null };
  }

  const { error } = await supabase.rpc('sync_breeding_due_alerts');
  return { error: error ? { message: error.message } : null };
}
