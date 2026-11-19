import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { dbQuery, dbExecute } from '../_lib/mysqlPool';
import { verifyJwtToken } from '../_lib/mysqlAuth';
import { applyApiCors } from '../_lib/cors';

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

  const isSuperAdmin = user.role === 'super_admin';
  const isAdmin = isSuperAdmin || user.role === 'system_admin';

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
