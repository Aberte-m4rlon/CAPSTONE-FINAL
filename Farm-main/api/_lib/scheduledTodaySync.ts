/**
 * Server-side Scheduled-Today Farm Alert Sync (`syncTodayScheduledAlerts`).
 * Runs inside the background cron sweep (`GET /api/push?action=cron`) so farmers
 * automatically receive Email + Background Web Push + In-App notifications on the
 * exact Philippine calendar day (`Asia/Manila`) for:
 *  - Scheduled vaccinations due today (`vaccinations.next_due_date` / `animals.next_vaccine_date`)
 *  - Scheduled medications / deworming / treatment follow-ups today (`inventory_usage.next_due_date` / `treatment_records`)
 *  - Scheduled planned breeding / mating today (`breeding_records.status = 'Planned'` & `mating_date = today`)
 *  - Medicine / vaccine / supply items expiring today (`inventory.expiry_date = today` with `quantity > 0`)
 *
 * (Birth / kidding due today is handled alongside this by `syncBreedingDueAlertsIfNeeded`.)
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { manilaTodayIso } from './breedingSyncCheck';
import { recordAndSendAutomatedNotification } from './emailNotifications';

type AutomatedEmailNotificationInput = Parameters<typeof recordAndSendAutomatedNotification>[1];

interface ActiveAnimalInfo {
  id: string;
  user_id: string;
  name: string;
  tag_id: string;
  species: string | null;
  next_vaccine_date: string | null;
  archived?: boolean | null;
  archived_at?: string | null;
  status?: string | null;
  is_sold?: boolean | null;
}

export interface ScheduledTodaySyncSummary {
  todayManila: string;
  checked: number;
  triggered: number;
  duplicates: number;
  byCategory: {
    vaccination: number;
    treatment: number;
    breeding: number;
    expiry: number;
  };
}

function isAnimalActiveRow(a: ActiveAnimalInfo): boolean {
  if (a.archived === true || a.archived_at) return false;
  if (a.is_sold === true) return false;
  const st = String(a.status || 'Active').trim().toLowerCase();
  return st !== 'sold' && st !== 'deceased' && st !== 'transferred' && st !== 'archived';
}

function toIsoDateOnly(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  return str.slice(0, 10);
}

function speciesTagLabel(species?: string | null): string {
  return /sheep|tupa/i.test(String(species || '')) ? 'Tupa' : 'Kambing';
}

export async function syncTodayScheduledAlerts(
  supabase: SupabaseClient | null,
  options?: {
    todayManila?: string;
    sendEmailFn?: any;
  },
): Promise<ScheduledTodaySyncSummary> {
  const todayManila = options?.todayManila || manilaTodayIso();
  const summary: ScheduledTodaySyncSummary = {
    todayManila,
    checked: 0,
    triggered: 0,
    duplicates: 0,
    byCategory: { vaccination: 0, treatment: 0, breeding: 0, expiry: 0 },
  };

  if (!supabase) return summary;

  const [animalsRes, vaccRes, usageRes, treatmentRes, plannedBreedingRes, inventoryRes] = await Promise.allSettled([
    supabase
      .from('animals')
      .select('id, user_id, name, tag_id, species, next_vaccine_date, archived, archived_at, status, is_sold'),
    supabase
      .from('vaccinations')
      .select('id, user_id, animal_id, vaccine_name, next_due_date')
      .eq('next_due_date', todayManila),
    supabase
      .from('inventory_usage')
      .select('id, user_id, animal_id, inventory_id, reason, treatment_status, dosage, next_due_date')
      .eq('next_due_date', todayManila),
    supabase
      .from('treatment_records')
      .select('id, user_id, animal_id, medicine_name, dosage, unit, status, start_date, end_date'),
    supabase
      .from('breeding_records')
      .select('id, user_id, animal_id, mating_date, status, archived_at')
      .eq('status', 'Planned')
      .eq('mating_date', todayManila),
    supabase
      .from('inventory')
      .select('id, user_id, name, category, quantity, unit, expiry_date')
      .eq('expiry_date', todayManila),
  ]);

  const animalRows: ActiveAnimalInfo[] =
    animalsRes.status === 'fulfilled' && Array.isArray(animalsRes.value.data)
      ? (animalsRes.value.data as ActiveAnimalInfo[])
      : [];

  const activeAnimalsById = new Map<string, ActiveAnimalInfo>();
  for (const a of animalRows) {
    if (a?.id && a?.user_id && isAnimalActiveRow(a)) {
      activeAnimalsById.set(String(a.id), a);
    }
  }

  const candidateAlerts: Array<{
    bucket: keyof ScheduledTodaySyncSummary['byCategory'];
    input: AutomatedEmailNotificationInput;
  }> = [];

  const vaccinatedAnimalKeysToday = new Set<string>();

  // 1A. Scheduled vaccinations today from `vaccinations.next_due_date`
  const vaccRows =
    vaccRes.status === 'fulfilled' && Array.isArray(vaccRes.value.data) ? vaccRes.value.data : [];
  for (const row of vaccRows as any[]) {
    if (toIsoDateOnly(row.next_due_date) !== todayManila) continue;
    const animal = activeAnimalsById.get(String(row.animal_id || ''));
    if (!animal) continue;
    const userId = String(row.user_id || animal.user_id);
    const dedupeAnimalKey = `${userId}:${animal.id}`;
    if (vaccinatedAnimalKeysToday.has(dedupeAnimalKey)) continue;
    vaccinatedAnimalKeysToday.add(dedupeAnimalKey);

    const vaccineName = String(row.vaccine_name || 'Bakuna').trim();
    candidateAlerts.push({
      bucket: 'vaccination',
      input: {
        userId,
        type: 'Vaccination',
        title: `Naka-schedule na bakuna ngayon: ${animal.name} (${animal.tag_id})`,
        message: `Naka-schedule ngayong araw (${todayManila}) ang bakunang ${vaccineName} para kay ${animal.name} (${animal.tag_id}). Ihanda ang bakuna at itala sa ALPASFARM pagkatapos mabakunahan.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/vaccinations',
        animalId: animal.id,
        relatedType: 'vaccination',
        relatedId: String(row.id || animal.id),
        eventKey: `sched_vacc_today:${animal.id}:${todayManila}`,
        metadata: {
          animalTag: animal.tag_id,
          animalName: animal.name,
          species: speciesTagLabel(animal.species),
          condition: `Naka-schedule na Bakuna Ngayong Araw (${vaccineName})`,
          recommendedAction: 'Bakunahan ang hayop ngayong araw at itala ang bagong vaccination record sa ALPASFARM.',
        },
      },
    });
  }

  // 1B. Scheduled vaccinations today from `animals.next_vaccine_date` (when not already covered by `vaccinations`)
  for (const animal of activeAnimalsById.values()) {
    if (toIsoDateOnly(animal.next_vaccine_date) !== todayManila) continue;
    const dedupeAnimalKey = `${animal.user_id}:${animal.id}`;
    if (vaccinatedAnimalKeysToday.has(dedupeAnimalKey)) continue;
    vaccinatedAnimalKeysToday.add(dedupeAnimalKey);

    candidateAlerts.push({
      bucket: 'vaccination',
      input: {
        userId: animal.user_id,
        type: 'Vaccination',
        title: `Naka-schedule na bakuna ngayon: ${animal.name} (${animal.tag_id})`,
        message: `Naka-schedule ngayong araw (${todayManila}) ang pagbabakuna ni ${animal.name} (${animal.tag_id}). Ihanda ang bakuna at itala pagkatapos mabakunahan.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/vaccinations',
        animalId: animal.id,
        relatedType: 'vaccination',
        relatedId: animal.id,
        eventKey: `sched_vacc_today:${animal.id}:${todayManila}`,
        metadata: {
          animalTag: animal.tag_id,
          animalName: animal.name,
          species: speciesTagLabel(animal.species),
          condition: 'Naka-schedule na Bakuna Ngayong Araw',
          recommendedAction: 'Bakunahan ang hayop ngayong araw at i-update ang vaccination record.',
        },
      },
    });
  }

  // 2A. Scheduled treatment / medication / deworming follow-ups today from `inventory_usage.next_due_date`
  const usageRows =
    usageRes.status === 'fulfilled' && Array.isArray(usageRes.value.data) ? usageRes.value.data : [];
  for (const row of usageRows as any[]) {
    if (toIsoDateOnly(row.next_due_date) !== todayManila) continue;
    const statusText = String(row.treatment_status || '').trim().toLowerCase();
    if (statusText.includes('tapos') || statusText === 'completed') continue;

    const animal = row.animal_id ? activeAnimalsById.get(String(row.animal_id)) : null;
    if (row.animal_id && !animal) continue;
    const userId = String(row.user_id || animal?.user_id || '');
    if (!userId) continue;

    const targetLabel = animal ? `${animal.name} (${animal.tag_id})` : 'Kawan';
    const treatmentDetail = String(row.reason || row.dosage || 'Gamot / Follow-up').trim();

    candidateAlerts.push({
      bucket: 'treatment',
      input: {
        userId,
        type: 'Medication',
        title: `Naka-schedule na gamot ngayon: ${targetLabel}`,
        message: `Naka-schedule ngayong araw (${todayManila}) ang gamot / follow-up (${treatmentDetail}) para sa ${targetLabel}. Ibigay sa tamang oras at itala sa Treatments.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/treatments',
        animalId: animal?.id || null,
        relatedType: 'medication',
        relatedId: String(row.id),
        eventKey: `sched_treatment_today:usage_${row.id}:${todayManila}`,
        metadata: {
          animalTag: animal?.tag_id || null,
          animalName: animal?.name || null,
          species: animal ? speciesTagLabel(animal.species) : null,
          condition: `Naka-schedule na Gamot Ngayong Araw (${treatmentDetail})`,
          recommendedAction: 'Ibigay ang nakatakdang gamot o follow-up ngayong araw at i-update ang status sa ALPASFARM.',
        },
      },
    });
  }

  // 2B. Scheduled treatments starting or ending today from `treatment_records`
  const treatmentRows =
    treatmentRes.status === 'fulfilled' && Array.isArray(treatmentRes.value.data) ? treatmentRes.value.data : [];
  for (const row of treatmentRows as any[]) {
    const statusLower = String(row.status || '').trim().toLowerCase();
    if (statusLower === 'completed' || statusLower === 'cancelled' || statusLower === 'discontinued') continue;
    const isStartToday = toIsoDateOnly(row.start_date) === todayManila;
    const isEndToday = toIsoDateOnly(row.end_date) === todayManila;
    if (!isStartToday && !isEndToday) continue;

    const animal = activeAnimalsById.get(String(row.animal_id || ''));
    if (!animal) continue;
    const userId = String(row.user_id || animal.user_id);
    const medLabel = [row.medicine_name, row.dosage, row.unit].filter(Boolean).join(' ').trim() || 'Paggamot';
    const phaseNote = isStartToday
      ? 'Naka-schedule ngayong araw ang simula ng gamot'
      : 'Huling araw ngayon ng nakatakdang paggamot';

    candidateAlerts.push({
      bucket: 'treatment',
      input: {
        userId,
        type: 'Medication',
        title: `Naka-schedule na paggamot ngayon: ${animal.name} (${animal.tag_id})`,
        message: `${phaseNote} (${medLabel}) para kay ${animal.name} (${animal.tag_id}) ngayong ${todayManila}.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/treatments',
        animalId: animal.id,
        relatedType: 'medication',
        relatedId: String(row.id),
        eventKey: `sched_treatment_today:tr_${row.id}:${todayManila}`,
        metadata: {
          animalTag: animal.tag_id,
          animalName: animal.name,
          species: speciesTagLabel(animal.species),
          condition: `Naka-schedule na Paggamot Ngayong Araw (${medLabel})`,
          recommendedAction: 'Suriin ang dosage at itala ang paggamot ngayong araw sa ALPASFARM.',
        },
      },
    });
  }

  // 3. Scheduled planned breeding / mating today (`breeding_records`)
  const plannedBreedingRows =
    plannedBreedingRes.status === 'fulfilled' && Array.isArray(plannedBreedingRes.value.data)
      ? plannedBreedingRes.value.data
      : [];
  for (const row of plannedBreedingRows as any[]) {
    if (row.archived_at) continue;
    if (toIsoDateOnly(row.mating_date) !== todayManila) continue;
    const animal = activeAnimalsById.get(String(row.animal_id || ''));
    if (!animal) continue;
    const userId = String(row.user_id || animal.user_id);

    candidateAlerts.push({
      bucket: 'breeding',
      input: {
        userId,
        type: 'Breeding',
        title: `Naka-schedule na pagpapalahi ngayon: ${animal.name} (${animal.tag_id})`,
        message: `Naka-schedule ngayong araw (${todayManila}) ang nakaplanong pagpapalahi ni ${animal.name} (${animal.tag_id}). Suriin ang kondisyon ng hayop at i-update ang breeding record.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/breeding',
        animalId: animal.id,
        relatedType: 'breeding',
        relatedId: String(row.id),
        eventKey: `sched_breeding_today:${row.id}:${todayManila}`,
        metadata: {
          animalTag: animal.tag_id,
          animalName: animal.name,
          species: speciesTagLabel(animal.species),
          condition: 'Naka-schedule na Pagpapalahi Ngayong Araw',
          recommendedAction: 'Suriin ang inahin/barako at i-update ang breeding status kapag naisagawa.',
        },
      },
    });
  }

  // 4. Medicine / vaccine / supply expiring today (`inventory`)
  const inventoryRows =
    inventoryRes.status === 'fulfilled' && Array.isArray(inventoryRes.value.data) ? inventoryRes.value.data : [];
  for (const item of inventoryRows as any[]) {
    if (toIsoDateOnly(item.expiry_date) !== todayManila) continue;
    if (Number(item.quantity ?? 0) <= 0) continue;
    const userId = String(item.user_id || '');
    if (!userId) continue;

    const itemName = String(item.name || 'Stock').trim();
    const qtyText = `${item.quantity} ${item.unit || ''}`.trim();
    candidateAlerts.push({
      bucket: 'expiry',
      input: {
        userId,
        type: 'Inventory',
        title: `Mag-eexpire ngayong araw: ${itemName}`,
        message: `Mag-eexpire ngayong araw (${todayManila}) ang stock na ${itemName} (${qtyText} ang natitira). Suriin agad at huwag nang gamitin sa hayop kapag paso na.`,
        priority: 'Critical',
        severity: 'critical',
        link: '/inventory',
        relatedType: 'inventory',
        relatedId: String(item.id),
        eventKey: `sched_expiry_today:${item.id}:${todayManila}`,
        metadata: {
          condition: `Stock Expiry Ngayong Araw (${itemName})`,
          recommendedAction: 'Suriin ang stock sa imbentaryo at ihiwalay ang paso nang gamot o bakuna.',
        },
      },
    });
  }

  summary.checked = candidateAlerts.length;

  for (const item of candidateAlerts) {
    try {
      const result = await recordAndSendAutomatedNotification(supabase, item.input, {
        sendEmailFn: options?.sendEmailFn,
      });
      if (result.emailStatus === 'duplicate') {
        summary.duplicates += 1;
      } else {
        summary.triggered += 1;
        summary.byCategory[item.bucket] += 1;
      }
    } catch (err) {
      console.warn('[scheduledTodaySync] Failed to dispatch scheduled alert:', err instanceof Error ? err.message : err);
    }
  }

  return summary;
}
