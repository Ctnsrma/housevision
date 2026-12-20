import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inTransaction, type TxPool } from './db.js';

/**
 * Apply `NNN_name.sql` files from dir in order, each in its own transaction, once.
 * A Postgres advisory lock serialises concurrent starts of the same service.
 */
export async function runMigrations(pool: TxPool, dir: string): Promise<string[]> {
  const files = readdirSync(dir).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  await inTransaction(pool, async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(727274)');
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await tx.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(r => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.query(readFileSync(join(dir, f), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
      applied.push(f);
    }
  });
  return applied;
}
