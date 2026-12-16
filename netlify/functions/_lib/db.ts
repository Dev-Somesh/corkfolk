import { Pool } from "@neondatabase/serverless";
import { ApiError } from "./http";

export interface DbClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface DbPoolLike {
  connect(): Promise<DbClient & { release(): void }>;
}

let testPool: DbPoolLike | null = null;
let cachedPool: DbPoolLike | null = null;
let cachedConnectionString: string | null = null;

export function setDbPoolForTests(pool: DbPoolLike | null): void {
  testPool = pool;
}

export function getDbPool(): DbPoolLike {
  if (testPool) {
    return testPool;
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Database connection is not configured."
    );
  }

  if (!cachedPool || cachedConnectionString !== connectionString) {
    const neonPool = new Pool({ connectionString });
    cachedPool = neonPool as unknown as DbPoolLike;
    cachedConnectionString = connectionString;
  }

  return cachedPool;
}

export async function withUserContext<T>(
  userId: string | null,
  fn: (db: DbClient) => Promise<T>
): Promise<T> {
  const pool = getDbPool();
  const client = await pool.connect();
  let began = false;

  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SET LOCAL ROLE corkfolk_app");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [
      userId ?? "",
    ]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    if (began) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* ignore rollback failure after transaction error */
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function withServiceContext<T>(
  fn: (db: DbClient) => Promise<T>
): Promise<T> {
  const pool = getDbPool();
  const client = await pool.connect();
  let began = false;

  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SELECT set_config('app.current_user_id', '', true)");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    if (began) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* ignore rollback failure after transaction error */
      }
    }
    throw err;
  } finally {
    client.release();
  }
}
