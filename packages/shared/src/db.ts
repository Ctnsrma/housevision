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

/**
 * Keep a pool's background errors from crashing the service (NFR-REL-01). When the database closes an idle connection
 * (a restart, a failover), pg emits 'error' on the pool; with no listener Node treats it as an uncaught exception and
 * the process exits. The pool has already dropped that client and opens a new one for the next query.
 */
export function watchPool<P extends { on(event: 'error', listener: (err: Error) => void): unknown }>(
  pool: P, logger: { warn(obj: object, msg: string): void },
): P {
  pool.on('error', err => logger.warn({ err }, 'database connection lost; the pool reconnects on the next query'));
  return pool;
}
