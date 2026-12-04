import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { dbQuery, dbExecute } from '../../_lib/mysqlPool';
import { verifyJwtToken } from '../../_lib/mysqlAuth';
import { applyApiCors } from '../../_lib/cors';

// Tables allowed for querying (users table intentionally excluded to protect password hashes)
const ALLOWED_TABLES = new Set([
  'profiles',
  'animals',
  'health_records',
  'health_assessments',
  'health_cases',
  'treatment_records',
  'deworming_records',
  'health_alerts',
  'weight_records',
  'breeding_records',
  'breeding_birth_events',
  'breeding_due_alerts',
  'vaccinations',
  'feed_records',
  'milk_records',
  'inventory',
  'inventory_transactions',
  'inventory_usage',
  'camera_health_screenings',
  'vet_training_samples',
  'vet_dataset_versions',
  'vet_model_evaluations',
  'animal_sales',
  'mortality_records',
  'notifications',
  'notification_deliveries',
  'notification_preferences',
  'recommendations',
  'settings',
  'gate_devices',
  'gate_sessions',
  'gate_events',
  'gate_qr_verifications',
  'gate_alerts',
  'gate_camera_crossings',
  'gate_detection_sightings',
  'gate_live_tracks',
  'camera_gate_settings',
  'camera_gate_events',
  'counting_sessions',
  'counting_session_events',
  'counting_session_recordings',
  'counting_session_recording_segments',
  'counting_session_recording_gaps',
  'counting_session_camera_outages',
  'activity_logs',
]);

function parseAuth(req: VercelRequest): { userId: string; role: string } | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const payload = verifyJwtToken(match[1]);
  if (!payload) return null;
  return { userId: payload.sub, role: payload.role };
}

const AUDITED_TABLES = new Set([
  'animals',
  'breeding_records',
  'animal_sales',
  'vaccinations',
  'treatment_records',
  'deworming_records',
  'inventory',
  'inventory_transactions',
  'inventory_usage',
  'camera_health_screenings',
  'health_records',
  'health_cases',
  'mortality_records',
  'weight_records',
  'settings',
  'notification_preferences',
  'profiles',
  'gate_sessions',
  'gate_devices',
]);

async function recordUserActivity(
  userId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  if (!AUDITED_TABLES.has(entityType)) return;
  try {
    await dbExecute(
      `INSERT INTO activity_logs (id, user_id, action, entity_type, entity_id, details)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [randomUUID(), userId, action, entityType, entityId, JSON.stringify(details)],
    );
  } catch {
    // Non-blocking audit log
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const user = parseAuth(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized. Mag-sign in muli upang magpatuloy.' });
  }

  const table = (req.query.table as string || '').toLowerCase();
  if (!table || !ALLOWED_TABLES.has(table)) {
    return res.status(400).json({ error: 'Table is not supported or not allowed.' });
  }

  const isAdmin = user.role === 'super_admin' || user.role === 'system_admin';
  const isSuperAdmin = isAdmin;

  try {
    switch (req.method) {
      case 'GET': {
        const selectCols = (req.query.select as string) || '*';
        const rawLimit = parseInt(req.query.limit as string || '200', 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 200;
        const rawOffset = parseInt(req.query.offset as string || '0', 10);
        const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;
        const orderBy = (req.query.order as string) || '';

        let whereClauses: string[] = [];
        let params: any[] = [];

        if (table === 'profiles' && !isAdmin) {
          whereClauses.push('id = ?');
          params.push(user.userId);
        }

        if (table === 'activity_logs' && !isAdmin) {
          whereClauses.push('user_id = ?');
          params.push(user.userId);
        }

        // RLS enforcement for tables with user_id
        const userScopedTables = [
          'animals', 'health_records', 'health_cases', 'treatment_records',
          'deworming_records', 'health_alerts', 'weight_records', 'breeding_records',
          'vaccinations', 'inventory', 'inventory_transactions', 'inventory_usage',
          'camera_health_screenings', 'animal_sales', 'mortality_records',
          'notifications', 'recommendations', 'gate_sessions', 'gate_devices',
          'vet_training_samples', 'settings', 'notification_preferences',
        ];

        if (!isSuperAdmin && userScopedTables.includes(table)) {
          whereClauses.push('user_id = ?');
          params.push(user.userId);
        }

        // Custom filters passed as JSON or query params
        if (req.query.filter) {
          try {
            const filters = typeof req.query.filter === 'string' ? JSON.parse(req.query.filter) : req.query.filter;
            for (const [col, val] of Object.entries(filters)) {
              if (val === null) {
                whereClauses.push(`${mysqlSafeIdent(col)} IS NULL`);
              } else if (Array.isArray(val)) {
                whereClauses.push(`${mysqlSafeIdent(col)} IN (${val.map(() => '?').join(',')})`);
                params.push(...val);
              } else if (typeof val === 'object' && val !== null) {
                const op = Object.keys(val)[0];
                const targetVal = (val as any)[op];
                if (op === 'neq') {
                  whereClauses.push(`${mysqlSafeIdent(col)} != ?`);
                  params.push(targetVal);
                } else if (op === 'gte') {
                  whereClauses.push(`${mysqlSafeIdent(col)} >= ?`);
                  params.push(targetVal);
                } else if (op === 'lte') {
                  whereClauses.push(`${mysqlSafeIdent(col)} <= ?`);
                  params.push(targetVal);
                } else if (op === 'gt') {
                  whereClauses.push(`${mysqlSafeIdent(col)} > ?`);
                  params.push(targetVal);
                } else if (op === 'lt') {
                  whereClauses.push(`${mysqlSafeIdent(col)} < ?`);
                  params.push(targetVal);
                } else if (op === 'like') {
                  whereClauses.push(`${mysqlSafeIdent(col)} LIKE ?`);
                  params.push(targetVal);
                }
              } else {
                whereClauses.push(`${mysqlSafeIdent(col)} = ?`);
                params.push(val);
              }
            }
          } catch {
            // Ignore malformed filter
          }
        }

        // Exact query param filters e.g. ?id=xxx
        for (const [key, val] of Object.entries(req.query)) {
          if (!['table', 'select', 'limit', 'offset', 'order', 'filter'].includes(key)) {
            whereClauses.push(`${mysqlSafeIdent(key)} = ?`);
            params.push(val);
          }
        }

        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const orderSql = orderBy ? `ORDER BY ${sanitizeOrder(orderBy)}` : '';

        if (table === 'activity_logs') {
          const actWhereSql = whereClauses.map((w) => w.replace(/\b(user_id|created_at|action|entity_type|entity_id)\b/g, 'al.$1')).join(' AND ');
          const actOrderSql = orderBy ? `ORDER BY ${sanitizeOrder(orderBy).replace(/`([a-zA-Z0-9_]+)`/g, 'al.`$1`')}` : 'ORDER BY al.`created_at` DESC';
          const actSql = `SELECT al.id, al.user_id, al.action, al.entity_type, al.entity_id, al.details, al.created_at, u.full_name AS actor_full_name, u.email AS actor_email FROM \`activity_logs\` al LEFT JOIN \`users\` u ON u.id = al.user_id ${actWhereSql ? `WHERE ${actWhereSql}` : ''} ${actOrderSql} LIMIT ? OFFSET ?`;
          params.push(limit, offset);
          const rawRows = await dbQuery(actSql, params);
          const moduleMap: Record<string, string> = {
            animals: 'Animals',
            breeding_records: 'Breeding',
            animal_sales: 'Sales',
            vaccinations: 'Vaccination',
            treatment_records: 'Treatment',
            deworming_records: 'Treatment',
            inventory: 'Inventory',
            inventory_transactions: 'Inventory',
            inventory_usage: 'Inventory',
            camera_health_screenings: 'Health',
            health_records: 'Health',
            health_cases: 'Health',
            health_alerts: 'Alerts',
            weight_records: 'Weight',
            mortality_records: 'Animals',
            settings: 'Settings',
            notification_preferences: 'Settings',
            users: 'Authentication',
            profiles: 'Users',
            gate_sessions: 'Camera',
            gate_devices: 'Camera',
          };
          const enriched = rawRows.map((row: any) => {
            let parsedDetails: Record<string, any> | null = null;
            if (typeof row.details === 'string') {
              try { parsedDetails = JSON.parse(row.details); } catch { parsedDetails = null; }
            } else if (row.details && typeof row.details === 'object') {
              parsedDetails = row.details;
            }
            const actorName = row.actor_full_name || row.actor_email || (row.user_id === 'system' ? 'Sistema' : null);
            const entityName = parsedDetails?.entity_name || parsedDetails?.name || parsedDetails?.animal_name || parsedDetails?.tag_id || parsedDetails?.email || row.entity_id || null;
            const status = parsedDetails?.status === 'failure' || row.action === 'auth_login_failed' ? 'failure' : 'success';
            return {
              id: row.id,
              actor_id: row.user_id,
              actor_name: actorName,
              created_at: row.created_at,
              module: parsedDetails?.module || moduleMap[String(row.entity_type || '').toLowerCase()] || 'System',
              action: row.action,
              entity_id: row.entity_id,
              entity_name: entityName,
              status,
              details: parsedDetails,
            };
          });
          return res.status(200).json(enriched);
        }

        const sql = `SELECT ${sanitizeSelect(selectCols)} FROM \`${table}\` ${whereSql} ${orderSql} LIMIT ? OFFSET ?`;
        params.push(limit, offset);

        const rows = await dbQuery(sql, params);
        return res.status(200).json(rows);
      }

      case 'POST': {
        if (table === 'profiles' && !isSuperAdmin) {
          return res.status(403).json({ error: 'Forbidden: cannot create profiles directly.' });
        }
        const body = req.body;
        if (!body) return res.status(400).json({ error: 'Missing request body' });

        const isArray = Array.isArray(body);
        const records = isArray ? body : [body];
        if (records.length > 200) {
          return res.status(400).json({ error: 'Too many records in a single batch.' });
        }
        const insertedRows = [];

        for (const record of records) {
          const rowData = { ...record };
          if (!rowData.id) rowData.id = randomUUID();
          if (table !== 'profiles') {
            if (!isSuperAdmin || !rowData.user_id) {
              rowData.user_id = user.userId;
            }
          }

          // Convert JSON objects / arrays to string for MySQL JSON column
          for (const [k, v] of Object.entries(rowData)) {
            if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
              rowData[k] = JSON.stringify(v);
            }
          }

          const columns = Object.keys(rowData).map((c) => mysqlSafeIdent(c));
          const placeholders = Object.keys(rowData).map(() => '?');
          const values = Object.values(rowData);

          const sql = `INSERT INTO \`${table}\` (${columns.join(', ')}) VALUES (${placeholders.join(', ')})
                       ON DUPLICATE KEY UPDATE ${Object.keys(rowData).map((c) => `${mysqlSafeIdent(c)}=VALUES(${mysqlSafeIdent(c)})`).join(', ')}`;

          await dbExecute(sql, values);
          insertedRows.push(rowData);
        }

        for (const r of insertedRows) {
          const name = r.name || r.animal_name || r.vaccine_name || r.medication_name || r.item_name || r.tag_id || null;
          void recordUserActivity(user.userId, 'created', table, r.id ? String(r.id) : null, {
            entity_name: name,
            tag_id: r.tag_id ?? undefined,
            eartag_number: r.eartag_number ?? undefined,
            species: r.species ?? undefined,
            status: 'success',
          });
        }

        return res.status(201).json(isArray ? insertedRows : insertedRows[0]);
      }

      case 'PATCH': {
        if (table === 'activity_logs') {
          return res.status(403).json({ error: 'Audit logs cannot be modified.' });
        }
        const body = req.body;
        if (!body) return res.status(400).json({ error: 'Missing request body' });

        let whereClauses: string[] = [];
        let params: any[] = [];

        // Collect filters from query
        for (const [key, val] of Object.entries(req.query)) {
          if (!['table', 'select', 'limit', 'offset', 'order', 'filter'].includes(key)) {
            whereClauses.push(`${mysqlSafeIdent(key)} = ?`);
            params.push(val);
          }
        }

        if (table === 'profiles' && !isSuperAdmin) {
          whereClauses.push('`id` = ?');
          params.push(user.userId);
        } else if (!isSuperAdmin) {
          whereClauses.push('`user_id` = ?');
          params.push(user.userId);
        }

        if (!whereClauses.length) {
          return res.status(400).json({ error: 'UPDATE requires at least one filter.' });
        }

        const updateData = { ...body };
        // Prevent mass-assignment privilege escalation on profiles
        if (table === 'profiles' && !isSuperAdmin) {
          delete updateData.role;
          delete updateData.is_active;
          delete updateData.id;
        }
        if (!isSuperAdmin) {
          delete updateData.user_id;
        }

        for (const [k, v] of Object.entries(updateData)) {
          if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
            updateData[k] = JSON.stringify(v);
          }
        }

        const updateKeys = Object.keys(updateData);
        if (!updateKeys.length) {
          return res.status(400).json({ error: 'No permitted fields provided for update.' });
        }

        const setClauses = updateKeys.map((c) => `${mysqlSafeIdent(c)} = ?`);
        const setValues = Object.values(updateData);

        const sql = `UPDATE \`${table}\` SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;
        const result = await dbExecute(sql, [...setValues, ...params]);

        if (result.affectedRows > 0) {
          const patchAction = updateData.archived === true
            ? 'archived'
            : updateData.archived === false
              ? 'restored'
              : 'updated';
          const entityId = typeof req.query.id === 'string' ? req.query.id : null;
          const entityName = updateData.name || updateData.animal_name || updateData.tag_id || null;
          void recordUserActivity(user.userId, patchAction, table, entityId, {
            entity_name: entityName,
            eartag_number: updateData.eartag_number ?? undefined,
            fields: updateKeys,
            status: 'success',
          });
        }

        return res.status(200).json({ affectedRows: result.affectedRows });
      }

      case 'DELETE': {
        if (table === 'activity_logs' || (table === 'profiles' && !isSuperAdmin)) {
          return res.status(403).json({ error: 'Forbidden: cannot delete protected records.' });
        }
        let whereClauses: string[] = [];
        let params: any[] = [];

        for (const [key, val] of Object.entries(req.query)) {
          if (!['table', 'select', 'limit', 'offset', 'order', 'filter'].includes(key)) {
            whereClauses.push(`${mysqlSafeIdent(key)} = ?`);
            params.push(val);
          }
        }

        if (!isSuperAdmin && table !== 'profiles') {
          whereClauses.push('`user_id` = ?');
          params.push(user.userId);
        }

        if (!whereClauses.length) {
          return res.status(400).json({ error: 'DELETE requires at least one filter.' });
        }

        const sql = `DELETE FROM \`${table}\` WHERE ${whereClauses.join(' AND ')}`;
        const result = await dbExecute(sql, params);

        if (result.affectedRows > 0) {
          const entityId = typeof req.query.id === 'string' ? req.query.id : null;
          void recordUserActivity(user.userId, 'deleted', table, entityId, { status: 'success' });
        }

        return res.status(200).json({ affectedRows: result.affectedRows });
      }

      default:
        return res.status(405).json({ error: `Method ${req.method} not allowed.` });
    }
  } catch (error: any) {
    console.error(`[api/db/query] Error on table ${table}:`, error);
    return res.status(500).json({ error: 'Database request could not be completed.' });
  }
}

function mysqlSafeIdent(ident: string): string {
  return `\`${ident.replace(/[^a-zA-Z0-9_]/g, '')}\``;
}

function sanitizeSelect(select: string): string {
  if (!select || select === '*') return '*';
  return select
    .split(',')
    .map((col) => col.trim())
    .filter((col) => /^[a-zA-Z0-9_* ]+$/.test(col))
    .map((col) => (col.includes(' ') || col === '*' ? col : `\`${col}\``))
    .join(', ');
}

function sanitizeOrder(order: string): string {
  const parts = order.split('.');
  const col = `\`${parts[0].replace(/[^a-zA-Z0-9_]/g, '')}\``;
  const dir = (parts[1] || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  return `${col} ${dir}`;
}
