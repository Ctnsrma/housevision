import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { OUTBOX_DDL, PROCESSED_EVENTS_DDL, OutboxRelay, enqueueEvent, idempotentHandler, inTransaction, NonRetryableError, getCorrelationId } from '../src';
import type { EventEnvelope } from '@housevision/contracts';

// Runs against a real PostgreSQL when TEST_DATABASE_URL is set (CI sets it); skipped otherwise.
const url = process.env.TEST_DATABASE_URL;
const evt = () => createEvent({ type: 'project.archived', producer: 'test', correlationId: 'corr-x', data: { projectId: randomUUID() } });

describe.skipIf(!url)('postgres: outbox + idempotent consumer', () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 5 });
    await pool.query(OUTBOX_DDL + PROCESSED_EVENTS_DDL + 'CREATE TABLE IF NOT EXISTS widgets (id uuid PRIMARY KEY);');
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { await pool.query('TRUNCATE outbox, processed_events, widgets'); });

  it('event row commits or rolls back with the business write', async () => {
    const e1 = evt(), e2 = evt();
    await inTransaction(pool, async tx => { await tx.query('INSERT INTO widgets VALUES ($1)', [randomUUID()]); await enqueueEvent(tx, e1); });
    await expect(inTransaction(pool, async tx => { await enqueueEvent(tx, e2); throw new Error('business rule failed'); })).rejects.toThrow();
    const { rows } = await pool.query('SELECT id FROM outbox');
    expect(rows.map(r => r.id)).toEqual([e1.id]);
  });

  it('refuses to enqueue an invalid event', async () => {
    const bad = { ...evt(), data: { projectId: 'nope' } } as EventEnvelope;
    await expect(inTransaction(pool, tx => enqueueEvent(tx, bad))).rejects.toThrow(/invalid event/);
  });

  it('relay publishes in order, marks rows, and does not republish', async () => {
    const events = [evt(), evt(), evt()];
    for (const e of events) await inTransaction(pool, tx => enqueueEvent(tx, e));
    const sent: string[] = [];
    const relay = new OutboxRelay(pool, { publish: async e => { sent.push(e.id); } });
    expect(await relay.runOnce()).toEqual({ published: 3, failed: 0 });
    expect(await relay.runOnce()).toEqual({ published: 0, failed: 0 });
    expect(sent).toEqual(events.map(e => e.id));
  });

  it('relay keeps write order for events from the same transaction', async () => {
    const events = Array.from({ length: 6 }, evt);
    await inTransaction(pool, async tx => { for (const e of events) await enqueueEvent(tx, e); });
    const sent: string[] = [];
    await new OutboxRelay(pool, { publish: async e => { sent.push(e.id); } }).runOnce();
    expect(sent).toEqual(events.map(e => e.id));
  });

  it('relay backs off a failing row and retries it later', async () => {
    const e = evt();
    await inTransaction(pool, tx => enqueueEvent(tx, e));
    let fail = true;
    const relay = new OutboxRelay(pool, { publish: async () => { if (fail) throw new Error('broker down'); } });
    expect(await relay.runOnce()).toEqual({ published: 0, failed: 1 });
    const row = (await pool.query('SELECT attempts, last_error, next_attempt_at > now() AS later FROM outbox')).rows[0];
    expect(row).toMatchObject({ attempts: 1, last_error: 'broker down', later: true });
    expect(await relay.runOnce()).toEqual({ published: 0, failed: 0 }); // not due yet
    fail = false;
    await pool.query('UPDATE outbox SET next_attempt_at = now()');
    expect(await relay.runOnce()).toEqual({ published: 1, failed: 0 });
  });

  it('two relays running concurrently never publish the same row twice', async () => {
    for (let i = 0; i < 40; i++) await inTransaction(pool, tx => enqueueEvent(tx, evt()));
    const sent: string[] = [];
    const publisher = { publish: async (e: EventEnvelope) => { await new Promise(r => setTimeout(r, 1)); sent.push(e.id); } };
    const a = new OutboxRelay(pool, publisher, { batchSize: 10 }), b = new OutboxRelay(pool, publisher, { batchSize: 10 });
    for (let i = 0; i < 3; i++) await Promise.all([a.runOnce(), b.runOnce()]);
    expect(sent.length).toBe(40);
    expect(new Set(sent).size).toBe(40);
  });

  it('consumer applies an event once, even when redelivered', async () => {
    let calls = 0;
    const handle = idempotentHandler({ pool, consumer: 'design-svc.membership', handle: async (_e, tx) => {
      calls++; expect(getCorrelationId()).toBe('corr-x'); await tx.query('INSERT INTO widgets VALUES ($1)', [randomUUID()]);
    } });
    const e = evt();
    expect(await handle(e)).toBe('processed');
    expect(await handle(JSON.parse(JSON.stringify(e)))).toBe('duplicate');
    expect(calls).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM widgets')).rows[0].n).toBe(1);
  });

  it('dedupe is per consumer', async () => {
    const e = evt();
    const mk = (c: string) => idempotentHandler({ pool, consumer: c, handle: async () => {} });
    expect(await mk('a')(e)).toBe('processed');
    expect(await mk('b')(e)).toBe('processed');
  });

  it('a failing handler rolls back so redelivery retries', async () => {
    let fail = true;
    const handle = idempotentHandler({ pool, consumer: 'c', handle: async (_e, tx) => {
      await tx.query('INSERT INTO widgets VALUES ($1)', [randomUUID()]); if (fail) throw new Error('transient');
    } });
    const e = evt();
    await expect(handle(e)).rejects.toThrow('transient');
    expect((await pool.query('SELECT count(*)::int AS n FROM widgets')).rows[0].n).toBe(0);
    fail = false;
    expect(await handle(e)).toBe('processed');
  });

  it('rejects malformed events as non-retryable', async () => {
    const handle = idempotentHandler({ pool, consumer: 'c', handle: async () => {} });
    await expect(handle({ hello: 'world' })).rejects.toBeInstanceOf(NonRetryableError);
  });
});

describe.skipIf(!url)('postgres: runMigrations', () => {
  it('applies files once, in order, and is safe to run concurrently', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { runMigrations } = await import('../src');
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dir, '002_add.sql'), 'ALTER TABLE mig_t ADD COLUMN b int;');
    writeFileSync(join(dir, '001_create.sql'), 'CREATE TABLE mig_t (a int);');
    writeFileSync(join(dir, 'notes.txt'), 'ignored');
    const pool = new pg.Pool({ connectionString: url, max: 4 });
    await pool.query('DROP TABLE IF EXISTS mig_t; DROP TABLE IF EXISTS schema_migrations;');
    const [a, b] = await Promise.all([runMigrations(pool, dir), runMigrations(pool, dir)]);
    expect([...a, ...b].sort()).toEqual(['001_create.sql', '002_add.sql']);
    expect(await runMigrations(pool, dir)).toEqual([]);
    await pool.query('INSERT INTO mig_t (a, b) VALUES (1, 2)');
    await pool.end();
  });
});
