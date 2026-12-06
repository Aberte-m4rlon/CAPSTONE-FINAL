import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { applyApiCors } from '../_lib/cors';
import { recordSecurityAlertEvent } from '../_lib/emailNotifications';
import { updateAccountEmail } from '../_lib/userEmail';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const SUPER_ADMIN_EMAILS = new Set(
  [
    'marlonaberte00@gmail.com',
    ...(process.env.SUPER_ADMIN_EMAILS || '').split(','),
    ...(process.env.VITE_SUPER_ADMIN_EMAILS || '').split(','),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);

const SYSTEM_ADMIN_EMAILS = new Set(
  [
    ...(process.env.ADMIN_EMAIL || '').split(','),
    ...(process.env.ADMIN_EMAILS || '').split(','),
    ...(process.env.VITE_ADMIN_EMAIL || '').split(','),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);

type AdminUserRole = 'farm_manager' | 'system_admin' | 'super_admin';

function jsonError(res: VercelResponse, status: number, error: string) {
  res.status(status).json({ error });
}

function toPhtMonthKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  // Convert to UTC+8 calendar YYYY-MM
  return new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

async function fetchAllRows<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 100000; from += pageSize) {
    const { data, error } = await loadPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message || 'Hindi ma-load ang talaan.');
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error('Masyadong malaki ang talaan para ma-load sa iisang request.');
}

async function safeFetchRows<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<T[]> {
  try {
    return await fetchAllRows(loadPage);
  } catch {
    return [];
  }
}

async function safeHeadCount(
  query: PromiseLike<{ count: number | null; error: { message?: string } | null }>,
): Promise<number> {
  try {
    const { count, error } = await query;
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const reqStartedAt = Date.now();
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'PATCH') {
    return jsonError(res, 405, 'Method not allowed.');
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonError(res, 503, 'Secure user management is not configured on the server.');
  }

  const authorization = req.headers.authorization || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonError(res, 401, 'Mag-sign in muli upang magpatuloy.');

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return jsonError(res, 401, 'Hindi valid ang session. Mag-sign in muli.');

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: requester, error: requesterError } = await adminClient
    .from('profiles')
    .select('role, is_active, email')
    .eq('id', authData.user.id)
    .maybeSingle();

  if (requesterError) return jsonError(res, 500, 'Hindi ma-verify ang administrator profile.');

  const authEmailLower = (authData.user.email || requester?.email || '').trim().toLowerCase();
  const resolvedRequesterRole: AdminUserRole = SUPER_ADMIN_EMAILS.has(authEmailLower)
    ? 'super_admin'
    : requester?.role === 'super_admin' || requester?.role === 'system_admin'
      ? requester.role
      : SYSTEM_ADMIN_EMAILS.has(authEmailLower)
        ? 'system_admin'
        : 'farm_manager';

  const isRequesterActive = requester ? requester.is_active !== false : true;

  if (!isRequesterActive || !['system_admin', 'super_admin'].includes(resolvedRequesterRole)) {
    const fwd = req.headers['x-forwarded-for'];
    const ip = (Array.isArray(fwd) ? fwd[0] : (typeof fwd === 'string' ? fwd.split(',')[0] : '')) || req.socket?.remoteAddress || '';
    void recordSecurityAlertEvent({
      userId: authData.user.id,
      action: 'unauthorized_access',
      details: 'Unauthorized request blocked at admin user management endpoint.',
      ipAddress: ip.trim() || undefined,
    }).catch(() => {});
    return jsonError(res, 403, 'Wala kang pahintulot para sa user management.');
  }

  if (req.method === 'PATCH') {
    if (!['system_admin', 'super_admin'].includes(resolvedRequesterRole)) {
      return jsonError(res, 403, 'Admin lang ang maaaring magbago ng account access.');
    }
    const body = req.body || {};
    const targetId = typeof body.userId === 'string' ? body.userId : '';
    if (!targetId) return jsonError(res, 400, 'Kailangan ang user ID.');
    if (targetId === authData.user.id && (body.action === 'role' || body.isActive === false)) {
      return jsonError(res, 400, 'Hindi maaaring baguhin o i-deactivate ang sariling Admin account.');
    }

    const { data: target, error: targetError } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', targetId)
      .maybeSingle();
    if (targetError) return jsonError(res, 500, 'Hindi ma-load ang user account.');
    if (!target) return jsonError(res, 404, 'Hindi makita ang user account.');

    const targetIsAdmin = target.role === 'super_admin' || target.role === 'system_admin';
    if ((body.action === 'role' || body.isActive === false) && targetIsAdmin && target.is_active !== false) {
      const { count, error: countError } = await adminClient
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .in('role', ['super_admin', 'system_admin'])
        .eq('is_active', true);
      if (countError) return jsonError(res, 500, 'Hindi ma-verify ang natitirang Admin accounts.');
      const demotesAdmin = body.action === 'role' && !['super_admin', 'system_admin'].includes(body.role);
      if ((demotesAdmin || body.isActive === false) && (count ?? 0) <= 1) {
        return jsonError(res, 409, 'Hindi maaaring alisin o i-deactivate ang huling aktibong Admin.');
      }
    }

    let update: Record<string, unknown>;
    if (body.action === 'email') {
      if (target.role === 'super_admin' && resolvedRequesterRole !== 'super_admin' && targetId !== authData.user.id) {
        return jsonError(res, 403, 'Super Admin lamang ang maaaring magpalit ng email ng isang Super Admin.');
      }
      const emailResult = await updateAccountEmail({
        adminClient,
        targetUserId: targetId,
        newEmail: body.email ?? body.newEmail,
        actorUserId: authData.user.id,
        allowInactiveTarget: true,
      });
      if (!emailResult.ok) {
        return jsonError(res, emailResult.status, emailResult.error);
      }
      return res.status(200).json({ success: true, email: emailResult.email, role: emailResult.role });
    } else if (body.action === 'role') {
      if (!['farm_manager', 'system_admin', 'super_admin'].includes(body.role)) {
        return jsonError(res, 400, 'Hindi valid ang role.');
      }
      // Normalize any promoted Admin role cleanly into unified super_admin DB value
      const normalizedRole = body.role === 'system_admin' ? 'super_admin' : body.role;
      update = { role: normalizedRole, updated_at: new Date().toISOString() };
    } else if (body.action === 'active' && typeof body.isActive === 'boolean') {
      update = { is_active: body.isActive, updated_at: new Date().toISOString() };
    } else {
      return jsonError(res, 400, 'Hindi valid ang account update.');
    }

    const { error: updateError } = await adminClient.from('profiles').update(update).eq('id', targetId);
    if (updateError) return jsonError(res, 500, 'Hindi na-save ang pagbabago sa user account.');
    return res.status(200).json({ success: true });
  }

  const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
  if (userId) {
    const [
      animals,
      weightRecords,
      vaccinations,
      treatments,
      screenings,
      inventory,
      gateSessions,
      activityLogs,
      settings,
      weightCount,
      screeningCount,
      treatmentCount,
      vaccinationCount,
      inventoryCount,
      inventoryTxCount,
      inventoryUsageCount,
      breedingCount,
      salesCount,
      mortalityCount,
      gateSessionCount,
      gateEventCount,
      countingSessionCount,
      activityLogCount,
    ] = await Promise.all([
      adminClient.from('animals').select('id,name,tag_id,species,breed,sex,status,weight_kg,vaccination_status,breeding_status,archived').eq('user_id', userId).eq('archived', false).order('name'),
      adminClient.from('weight_records').select('id,animal_id,record_date,weight_kg,weight_change_kg,created_at').eq('user_id', userId).is('archived_at', null).order('record_date', { ascending: false }).limit(25),
      adminClient.from('vaccinations').select('id,animal_id,vaccine_name,date_given,next_due_date,created_at').eq('user_id', userId).is('archived_at', null).order('date_given', { ascending: false }).limit(25),
      adminClient.from('treatment_records').select('id,animal_id,medicine_name,dosage,unit,start_date,status,created_at').eq('user_id', userId).is('archived_at', null).order('start_date', { ascending: false }).limit(25),
      adminClient.from('camera_health_screenings').select('id,animal_id,prediction,risk_level,visible_status,scan_type,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(25),
      adminClient.from('inventory').select('id,name,category,quantity,unit,minimum_stock').eq('user_id', userId).is('archived_at', null).order('name'),
      adminClient.from('gate_sessions').select('id,session_name,status,total_entry_count,total_exit_count,started_at').eq('user_id', userId).order('started_at', { ascending: false }).limit(15),
      adminClient.from('activity_logs').select('id,module,action,entity_name,status,created_at').eq('farm_user_id', userId).order('created_at', { ascending: false }).limit(30),
      adminClient.from('settings').select('*').eq('user_id', userId).maybeSingle(),
      safeHeadCount(adminClient.from('weight_records').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('camera_health_screenings').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('treatment_records').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('vaccinations').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('inventory').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('inventory_transactions').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('inventory_usage').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('breeding_records').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('animal_sales').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('mortality_records').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('gate_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('gate_events').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('counting_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId)),
      safeHeadCount(adminClient.from('activity_logs').select('id', { count: 'exact', head: true }).eq('farm_user_id', userId)),
    ]);

    const detailError = animals.error || weightRecords.error || vaccinations.error || settings.error;
    if (detailError) return jsonError(res, 500, 'Hindi ma-load ang detalye ng bukid.');

    const animalRows = animals.data || [];
    const counts = {
      animals: animalRows.length,
      weightRecords: weightCount,
      cameraHealthScreenings: screeningCount,
      treatmentRecords: treatmentCount,
      vaccinations: vaccinationCount,
      inventory: inventoryCount,
      inventoryTransactions: inventoryTxCount,
      inventoryUsage: inventoryUsageCount,
      breedingRecords: breedingCount,
      animalSales: salesCount,
      mortalityRecords: mortalityCount,
      gateSessions: gateSessionCount,
      gateEvents: gateEventCount,
      countingSessions: countingSessionCount,
      activityLogs: activityLogCount,
      totalRecords:
        animalRows.length +
        weightCount +
        screeningCount +
        treatmentCount +
        vaccinationCount +
        inventoryCount +
        inventoryTxCount +
        inventoryUsageCount +
        breedingCount +
        salesCount +
        mortalityCount +
        gateSessionCount +
        gateEventCount +
        countingSessionCount +
        activityLogCount,
    };

    return res.status(200).json({
      counts,
      animals: animalRows,
      weightRecords: weightRecords.data || [],
      vaccinations: vaccinations.data || [],
      treatments: treatments.data || [],
      screenings: screenings.data || [],
      inventory: inventory.data || [],
      gateSessions: gateSessions.data || [],
      activityLogs: activityLogs.data || [],
      settings: settings.data,
    });
  }

  try {
    const [
      authRows,
      profileRows,
      settingRows,
      animalRows,
      weightRows,
      screeningRows,
      treatmentRows,
      vaccinationRows,
      inventoryRows,
      inventoryTxRows,
      inventoryUsageRows,
      breedingRows,
      salesRows,
      mortalityRows,
      gateSessionRows,
      gateEventRows,
      countingSessionRows,
      countingEventCount,
      notificationCount,
      activityLogRows,
      recentActivityRes,
    ] = await Promise.all([
      (async () => {
        type ListedAuthUser = NonNullable<Awaited<ReturnType<typeof adminClient.auth.admin.listUsers>>['data']>['users'][number];
        const rows: ListedAuthUser[] = [];
        for (let page = 1; page <= 100; page += 1) {
          const result = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
          if (result.error) throw result.error;
          rows.push(...result.data.users);
          if (result.data.users.length < 1000) return rows;
        }
        throw new Error('Masyadong maraming authentication account para ma-load.');
      })(),
      fetchAllRows((from, to) => adminClient.from('profiles').select('id,role,full_name,is_active,created_at,email').range(from, to)),
      safeFetchRows<{ user_id: string; farm_name: string | null }>((from, to) => adminClient.from('settings').select('user_id,farm_name').range(from, to)),
      safeFetchRows<{ user_id: string; archived: boolean | null; status: string | null; species: string | null }>((from, to) => adminClient.from('animals').select('user_id,archived,status,species').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('weight_records').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('camera_health_screenings').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('treatment_records').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('vaccinations').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string; archived_at: string | null }>((from, to) => adminClient.from('inventory').select('user_id,created_at,archived_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('inventory_transactions').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('inventory_usage').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; status: string | null; created_at: string }>((from, to) => adminClient.from('breeding_records').select('user_id,status,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('animal_sales').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; recorded_at: string | null; corrected_at: string | null }>((from, to) => adminClient.from('mortality_records').select('user_id,recorded_at,corrected_at').range(from, to)),
      safeFetchRows<{ user_id: string; started_at: string | null; created_at?: string }>((from, to) => adminClient.from('gate_sessions').select('user_id,started_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('gate_events').select('user_id,created_at').range(from, to)),
      safeFetchRows<{ user_id: string; created_at: string }>((from, to) => adminClient.from('counting_sessions').select('user_id,created_at').range(from, to)),
      safeHeadCount(adminClient.from('counting_session_events').select('id', { count: 'exact', head: true })),
      safeHeadCount(adminClient.from('notifications').select('id', { count: 'exact', head: true })),
      safeFetchRows<{ farm_user_id: string; module: string | null; created_at: string }>((from, to) => adminClient.from('activity_logs').select('farm_user_id,module,created_at').range(from, to)),
      adminClient
        .from('activity_logs')
        .select('id,farm_user_id,actor_name,module,action,entity_name,status,created_at')
        .order('created_at', { ascending: false })
        .limit(45),
    ]);

    const authById = new Map(authRows.map((user) => [user.id, user]));
    const countByKey = <T,>(rows: T[], getKey: (row: T) => string | null | undefined) => {
      const counts = new Map<string, number>();
      for (const row of rows) {
        const key = getKey(row);
        if (!key) continue;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return counts;
    };

    const nonArchivedAnimals = animalRows.filter((row) => !row.archived);
    const activeHerdAnimals = nonArchivedAnimals.filter((row) => (row.status || 'Active') !== 'Deceased' && row.status !== 'Sold' && row.status !== 'Transferred');

    const animalCounts = countByKey(nonArchivedAnimals, (r) => r.user_id);
    const weightCounts = countByKey(weightRows, (r) => r.user_id);
    const screeningCounts = countByKey(screeningRows, (r) => r.user_id);
    const treatmentCounts = countByKey(treatmentRows, (r) => r.user_id);
    const vaccinationCounts = countByKey(vaccinationRows, (r) => r.user_id);
    const inventoryCounts = countByKey(inventoryRows.filter((r) => !r.archived_at), (r) => r.user_id);
    const invTxCounts = countByKey(inventoryTxRows, (r) => r.user_id);
    const invUsageCounts = countByKey(inventoryUsageRows, (r) => r.user_id);
    const breedingCounts = countByKey(breedingRows, (r) => r.user_id);
    const salesCounts = countByKey(salesRows, (r) => r.user_id);
    const activeMortalityRows = mortalityRows.filter((r) => !r.corrected_at);
    const mortalityCounts = countByKey(activeMortalityRows, (r) => r.user_id);
    const gateSessionCounts = countByKey(gateSessionRows, (r) => r.user_id);
    const gateEventCounts = countByKey(gateEventRows, (r) => r.user_id);
    const countingSessionCounts = countByKey(countingSessionRows, (r) => r.user_id);
    const logCounts = countByKey(activityLogRows, (r) => r.farm_user_id);

    const farmNames = new Map(settingRows.map((row) => [row.user_id, row.farm_name]));
    const userLabelMap = new Map<string, { email: string; farm_name: string | null }>();

    const users = profileRows.map((profile) => {
      const authUser = authById.get(profile.id);
      const email = authUser?.email || profile.email || `user-${profile.id.slice(0, 8)}`;
      const emailLower = email.trim().toLowerCase();
      const effectiveRole: AdminUserRole = SUPER_ADMIN_EMAILS.has(emailLower)
        ? 'super_admin'
        : profile.role === 'super_admin' || profile.role === 'system_admin'
          ? profile.role
          : SYSTEM_ADMIN_EMAILS.has(emailLower)
            ? 'system_admin'
            : 'farm_manager';
      const farmName = farmNames.get(profile.id) || null;
      userLabelMap.set(profile.id, { email, farm_name: farmName });

      const breakdown = {
        animals: animalCounts.get(profile.id) || 0,
        weights: weightCounts.get(profile.id) || 0,
        screenings: screeningCounts.get(profile.id) || 0,
        treatments: treatmentCounts.get(profile.id) || 0,
        vaccinations: vaccinationCounts.get(profile.id) || 0,
        inventory: (inventoryCounts.get(profile.id) || 0) + (invTxCounts.get(profile.id) || 0) + (invUsageCounts.get(profile.id) || 0),
        breeding: breedingCounts.get(profile.id) || 0,
        sales: salesCounts.get(profile.id) || 0,
        mortality: mortalityCounts.get(profile.id) || 0,
        cameraGate: (gateSessionCounts.get(profile.id) || 0) + (gateEventCounts.get(profile.id) || 0) + (countingSessionCounts.get(profile.id) || 0),
        activityLogs: logCounts.get(profile.id) || 0,
      };
      const totalRecords =
        breakdown.animals +
        breakdown.weights +
        breakdown.screenings +
        breakdown.treatments +
        breakdown.vaccinations +
        breakdown.inventory +
        breakdown.breeding +
        breakdown.sales +
        breakdown.mortality +
        breakdown.cameraGate +
        breakdown.activityLogs;

      return {
        id: profile.id,
        email,
        created_at: authUser?.created_at || profile.created_at || '',
        last_sign_in_at: authUser?.last_sign_in_at || null,
        animal_count: breakdown.animals,
        farm_name: farmName,
        role: effectiveRole,
        is_active: profile.is_active ?? true,
        full_name: profile.full_name || null,
        record_breakdown: breakdown,
        total_records: totalRecords,
      };
    });

    const tableCounts = {
      profiles: profileRows.length,
      settings: settingRows.length,
      animals: animalRows.length,
      animalsActive: activeHerdAnimals.length,
      goatsActive: activeHerdAnimals.filter((r) => (r.species || '').toLowerCase() !== 'sheep').length,
      sheepActive: activeHerdAnimals.filter((r) => (r.species || '').toLowerCase() === 'sheep').length,
      weightRecords: weightRows.length,
      cameraHealthScreenings: screeningRows.length,
      treatmentRecords: treatmentRows.length,
      vaccinations: vaccinationRows.length,
      inventoryItems: inventoryRows.length,
      inventoryTransactions: inventoryTxRows.length,
      inventoryUsage: inventoryUsageRows.length,
      breedingRecords: breedingRows.length,
      animalSales: salesRows.length,
      mortalityRecords: activeMortalityRows.length,
      gateSessions: gateSessionRows.length,
      gateEvents: gateEventRows.length,
      countingSessions: countingSessionRows.length,
      countingSessionEvents: countingEventCount,
      notifications: notificationCount,
      activityLogs: activityLogRows.length,
    };

    const grandTotalRecords =
      tableCounts.profiles +
      tableCounts.settings +
      tableCounts.animals +
      tableCounts.weightRecords +
      tableCounts.cameraHealthScreenings +
      tableCounts.treatmentRecords +
      tableCounts.vaccinations +
      tableCounts.inventoryItems +
      tableCounts.inventoryTransactions +
      tableCounts.inventoryUsage +
      tableCounts.breedingRecords +
      tableCounts.animalSales +
      tableCounts.mortalityRecords +
      tableCounts.gateSessions +
      tableCounts.gateEvents +
      tableCounts.countingSessions +
      tableCounts.countingSessionEvents +
      tableCounts.notifications +
      tableCounts.activityLogs;

    const coreOperationsTotal =
      tableCounts.weightRecords +
      tableCounts.cameraHealthScreenings +
      tableCounts.treatmentRecords +
      tableCounts.vaccinations +
      tableCounts.inventoryItems +
      tableCounts.inventoryTransactions +
      tableCounts.inventoryUsage;

    const cameraGateTotal =
      tableCounts.gateSessions +
      tableCounts.gateEvents +
      tableCounts.countingSessions +
      tableCounts.countingSessionEvents;

    // Build chronological monthly system activity trend in Asia/Manila (last 8 active months)
    const monthBuckets = new Map<string, {
      month: string;
      weights: number;
      screenings: number;
      treatments: number;
      vaccinations: number;
      inventory: number;
      gateEvents: number;
      logs: number;
      total: number;
    }>();

    const ensureBucket = (ym: string) => {
      let bucket = monthBuckets.get(ym);
      if (!bucket) {
        bucket = { month: ym, weights: 0, screenings: 0, treatments: 0, vaccinations: 0, inventory: 0, gateEvents: 0, logs: 0, total: 0 };
        monthBuckets.set(ym, bucket);
      }
      return bucket;
    };

    const tallySeries = (
      rows: Array<{ created_at?: string | null; started_at?: string | null }>,
      key: 'weights' | 'screenings' | 'treatments' | 'vaccinations' | 'inventory' | 'gateEvents' | 'logs',
    ) => {
      for (const row of rows) {
        const ym = toPhtMonthKey(row.created_at ?? row.started_at ?? null);
        if (!ym) continue;
        const b = ensureBucket(ym);
        b[key] += 1;
        if (key !== 'logs') b.total += 1;
      }
    };

    tallySeries(weightRows, 'weights');
    tallySeries(screeningRows, 'screenings');
    tallySeries(treatmentRows, 'treatments');
    tallySeries(vaccinationRows, 'vaccinations');
    tallySeries([...inventoryRows, ...inventoryTxRows, ...inventoryUsageRows], 'inventory');
    tallySeries([...gateEventRows, ...gateSessionRows], 'gateEvents');
    tallySeries(activityLogRows, 'logs');

    const monthlyTrend = [...monthBuckets.values()]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-8);

    const moduleBreakdown = countByKey(activityLogRows, (r) => r.module || 'System');
    const activityModules = [...moduleBreakdown.entries()]
      .map(([module, count]) => ({ module, count }))
      .sort((a, b) => b.count - a.count);

    const recentActivity = ((recentActivityRes.data || []) as Array<{
      id: string;
      farm_user_id: string;
      actor_name: string | null;
      module: string;
      action: string;
      entity_name: string | null;
      status: string | null;
      created_at: string;
    }>).map((entry) => {
      const owner = userLabelMap.get(entry.farm_user_id);
      return {
        ...entry,
        farm_email: owner?.email || null,
        farm_name: owner?.farm_name || null,
      };
    });

    return res.status(200).json({
      users,
      systemOverview: {
        grandTotalRecords,
        coreOperationsTotal,
        cameraGateTotal,
        tableCounts,
        monthlyTrend,
        activityModules,
        recentActivity,
        generatedAt: new Date().toISOString(),
        queryDurationMs: Date.now() - reqStartedAt,
      },
    });
  } catch (error) {
    console.error('[admin/users] Could not load user summaries:', error);
    return jsonError(res, 500, 'Hindi ma-load ang user accounts at farm summaries.');
  }
}
