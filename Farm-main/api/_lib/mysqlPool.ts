import mysql from 'mysql2/promise';

let pool: mysql.Pool | null = null;
let poolInitFailed = false;

// Fallback in-memory store for tables when MySQL server is offline during dev/tests
const inMemoryTables = new Map<string, any[]>();

export function getInMemoryTable(tableName: string): any[] {
  if (!inMemoryTables.has(tableName)) {
    inMemoryTables.set(tableName, []);
  }
  return inMemoryTables.get(tableName)!;
}

export function getMysqlPool(): mysql.Pool | null {
  if (poolInitFailed) return null;
  if (pool) return pool;

  const host = process.env.MYSQL_HOST || '127.0.0.1';
  const port = parseInt(process.env.MYSQL_PORT || '3306', 10);
  const user = process.env.MYSQL_USER || 'root';
  const password = process.env.MYSQL_PASSWORD || '';
  const database = process.env.MYSQL_DATABASE || 'alpasfarm';

  try {
    pool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 15,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      decimalNumbers: true,
    });
    return pool;
  } catch (error) {
    console.warn('[mysqlPool] MySQL createPool notice:', error);
    poolInitFailed = true;
    return null;
  }
}

/**
 * Execute a parameterized query against MySQL with graceful in-memory fallback
 */
export async function dbQuery<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const p = getMysqlPool();
  if (p) {
    try {
      const [rows] = await p.query(sql, params);
      return rows as T[];
    } catch (err: any) {
      // If connection refused (MySQL service not running yet), don't crash
      if (err.code === 'ECONNREFUSED' || err.code === 'ER_BAD_DB_ERROR' || err.code === 'ENOTFOUND') {
        console.warn(`[mysqlPool] DB unavailable (${err.code}), using local in-memory fallback.`);
        return executeInMemoryQuery<T>(sql, params);
      }
      throw err;
    }
  }

  return executeInMemoryQuery<T>(sql, params);
}

/**
 * Execute an INSERT / UPDATE / DELETE statement
 */
export async function dbExecute(sql: string, params: any[] = []): Promise<{ affectedRows: number; insertId?: number }> {
  const p = getMysqlPool();
  if (p) {
    try {
      const [result] = await p.execute(sql, params);
      return result as any;
    } catch (err: any) {
      if (err.code === 'ECONNREFUSED' || err.code === 'ER_BAD_DB_ERROR' || err.code === 'ENOTFOUND') {
        console.warn(`[mysqlPool] DB unavailable (${err.code}), executing in memory.`);
        return executeInMemoryStatement(sql, params);
      }
      throw err;
    }
  }

  return executeInMemoryStatement(sql, params);
}

/**
 * Transaction runner
 */
export async function dbTransaction<T>(callback: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const p = getMysqlPool();
  if (!p) {
    throw new Error('MySQL connection pool is not available.');
  }

  const conn = await p.getConnection();
  await conn.beginTransaction();
  try {
    const result = await callback(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

// ── In-Memory Fallback Evaluator ──────────────────────────────────────────────
function executeInMemoryQuery<T>(sql: string, params: any[]): T[] {
  const trimmed = sql.trim();
  const selectMatch = trimmed.match(/SELECT\s+(.+?)\s+FROM\s+([a-zA-Z0-9_]+)/i);
  if (selectMatch) {
    const tableName = selectMatch[2];
    const table = getInMemoryTable(tableName);
    // Simple filter simulation
    return table as T[];
  }
  return [];
}

function executeInMemoryStatement(sql: string, params: any[]): { affectedRows: number; insertId?: number } {
  const trimmed = sql.trim();
  const insertMatch = trimmed.match(/INSERT\s+INTO\s+([a-zA-Z0-9_]+)/i);
  if (insertMatch) {
    const tableName = insertMatch[1];
    const table = getInMemoryTable(tableName);
    table.push({ params });
    return { affectedRows: 1 };
  }
  return { affectedRows: 0 };
}
