/** Minimal SQL surface; pg Pool, PoolClient and Client satisfy it. */
export interface Queryable {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches pg, whose untyped rows are any
  query<R = any>(sql: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>;
}
/** A pool that can hand out a dedicated client for a transaction (pg.Pool). */
export interface TxPool {
  connect(): Promise<Queryable & { release(err?: Error | boolean): void }>;
}

/** Run fn inside BEGIN/COMMIT on a dedicated client; ROLLBACK on error. */
export async function inTransaction<T>(pool: TxPool, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
