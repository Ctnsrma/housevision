import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import amqp from 'amqplib';
import { MongoClient } from 'mongodb';
import { Redis } from 'ioredis';
import { SmtpSink } from './smtp.ts';

export interface StackEnv { databaseUrl: string; amqpUrl: string; mongoUrl: string; redisUrl?: string }

/** The test infrastructure from the environment (the same variables as every other suite); undefined skips the test. */
export function stackEnv(env = process.env): StackEnv | undefined {
  const { TEST_DATABASE_URL: databaseUrl, TEST_AMQP_URL: amqpUrl, TEST_MONGO_URL: mongoUrl, TEST_REDIS_URL: redisUrl } = env;
  return databaseUrl && amqpUrl && mongoUrl ? { databaseUrl, amqpUrl, mongoUrl, redisUrl } : undefined;
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DATABASES = { identity: 'hv_it_identity', project: 'hv_it_project', site: 'hv_it_site', design: 'hv_it_design', estimation: 'hv_it_estimation', collab: 'hv_it_collab', admin: 'hv_it_admin', billing: 'hv_it_billing' } as const;
const MONGO_DB = 'hv_it_design';
const NOTIFICATION_DB = 'hv_it_notification';
/** Durable queues the services declare on the shared broker; emptied before and removed after a run. */
const QUEUES = ['generation-worker.jobs', 'design-svc.events', 'project-svc.user-directory', 'project-svc.status', 'collab-svc.events', 'admin-bff.audit', 'notification-svc.events', 'site-svc.events', 'estimation-svc.events', 'billing-svc.events', 'project-svc.plans'];

interface Proc { name: string; child: ChildProcess; log: string[]; exited?: number | null }

/**
 * Starts the services as separate processes from their own `src/main.ts`, as in deployment
 * (database per service, events over RabbitMQ, mail over SMTP), and the gateway in front of them.
 */
export class Stack {
  readonly smtp = new SmtpSink();
  gatewayUrl = '';
  /** ws://…/realtime when TEST_REDIS_URL is set (realtime-gateway needs Redis), else ''. */
  realtimeUrl = '';
  private readonly procs: Proc[] = [];

  constructor(private readonly env: StackEnv) {}

  async start(): Promise<void> {
    await Promise.all([this.freshDatabases(), this.freshMongo(), this.resetQueues(), this.resetRateLimits(), this.smtp.start()]);
    const [identity, project, site, design, worker, estimation, admin, gateway, collab, realtime, notification, billing] = await Promise.all(Array.from({ length: 12 }, freePort));
    const url = (p: number) => `http://127.0.0.1:${p}`;
    const jwks = `${url(identity)}/.well-known/jwks.json`;
    const common = { NODE_ENV: 'test', LOG_LEVEL: 'warn', AMQP_URL: this.env.amqpUrl };

    this.spawn('identity-svc', identity, {
      ...common, DATABASE_URL: this.db('identity'), SMTP_URL: `smtp://127.0.0.1:${this.smtp.port}`,
      APP_BASE_URL: 'http://localhost:8080', SCRYPT_N: '16384',
    });
    this.spawn('project-svc', project, {
      ...common, DATABASE_URL: this.db('project'), JWKS_URL: jwks, SMTP_URL: `smtp://127.0.0.1:${this.smtp.port}`,
    });
    this.spawn('site-svc', site, { ...common, DATABASE_URL: this.db('site'), JWKS_URL: jwks, PROJECT_URL: url(project) });
    this.spawn('design-svc', design, {
      ...common, DATABASE_URL: this.db('design'), MONGO_URL: this.env.mongoUrl, MONGO_DB, JWKS_URL: jwks,
      PROJECT_URL: url(project), SITE_URL: url(site), ...(this.env.redisUrl ? { REDIS_URL: this.env.redisUrl } : {}),
    });
    this.spawn('estimation-svc', estimation, {
      ...common, DATABASE_URL: this.db('estimation'), JWKS_URL: jwks, PROJECT_URL: url(project), SITE_URL: url(site), DESIGN_URL: url(design),
    });
    this.spawn('collab-svc', collab, { ...common, DATABASE_URL: this.db('collab'), JWKS_URL: jwks, PROJECT_URL: url(project), DESIGN_URL: url(design) });
    this.spawn('admin-bff', admin, { ...common, DATABASE_URL: this.db('admin'), JWKS_URL: jwks, SITE_URL: url(site), ESTIMATION_URL: url(estimation) });
    this.spawn('notification-svc', notification, {
      ...common, MONGO_URL: this.env.mongoUrl, MONGO_DB: NOTIFICATION_DB, JWKS_URL: jwks, SMTP_URL: `smtp://127.0.0.1:${this.smtp.port}`,
      APP_BASE_URL: 'http://localhost:8080', UNSUBSCRIBE_SECRET: 'integration-test-unsubscribe-secret-0123456789', DELIVERY_POLL_MS: '200',
      ...(this.env.redisUrl ? { REDIS_URL: this.env.redisUrl } : {}),
    });
    // The sandbox provider posts its signed webhooks through the gateway, as a real provider would.
    this.spawn('billing-svc', billing, {
      ...common, DATABASE_URL: this.db('billing'), JWKS_URL: jwks, APP_BASE_URL: 'http://localhost:8080',
      WEBHOOK_SECRET: 'integration-test-webhook-secret-0123456789', SANDBOX_WEBHOOK_URL: `${url(gateway)}/v1/billing/webhooks/provider`,
    });
    const live = this.env.redisUrl ? [['realtime-gateway', realtime] as const] : [];
    if (this.env.redisUrl) {
      this.spawn('realtime-gateway', realtime, { ...common, REDIS_URL: this.env.redisUrl, JWKS_URL: jwks, PROJECT_URL: url(project), DESIGN_URL: url(design) });
    }
    this.spawn('generation-worker', worker, { ...common, CONCURRENCY: '2', PROGRESS_INTERVAL_MS: '500' });
    this.spawn('api-gateway', gateway, {
      // Every test signs in from 127.0.0.1, so the per-IP limit on public auth calls (NFR-SEC-09, tested in api-gateway) is raised.
      NODE_ENV: 'test', LOG_LEVEL: 'warn', RATE_AUTH_PER_IP_PER_MIN: '200', IDENTITY_URL: url(identity), PROJECT_URL: url(project), SITE_URL: url(site),
      DESIGN_URL: url(design), ESTIMATION_URL: url(estimation), COLLAB_URL: url(collab), ADMIN_URL: url(admin), NOTIFICATION_URL: url(notification), BILLING_URL: url(billing),
      ...(this.env.redisUrl ? { REDIS_URL: this.env.redisUrl } : {}),
    });

    await Promise.all([
      ['identity-svc', identity], ['project-svc', project], ['site-svc', site],
      ['design-svc', design], ['estimation-svc', estimation], ['collab-svc', collab], ['admin-bff', admin], ['notification-svc', notification], ['billing-svc', billing], ['generation-worker', worker], ['api-gateway', gateway], ...live,
    ].map(([name, port]) => this.healthy(name as string, port as number)));
    this.gatewayUrl = url(gateway);
    if (this.env.redisUrl) this.realtimeUrl = `ws://127.0.0.1:${realtime}/realtime`;
  }

  async stop(): Promise<void> {
    await Promise.all(this.procs.map(p => new Promise<void>(resolve => {
      if (p.exited !== undefined) return resolve();
      const timer = setTimeout(() => { p.child.kill('SIGKILL'); resolve(); }, 10_000);
      p.child.once('exit', () => { clearTimeout(timer); resolve(); });
      p.child.kill('SIGTERM');
    })));
    await Promise.allSettled([this.smtp.stop(), this.resetQueues(true)]);
  }

  /** The last log lines of every service, for a failure message. */
  logs(lines = 40): string {
    return this.procs.map(p => `--- ${p.name}${p.exited !== undefined ? ` (exited ${p.exited})` : ''}\n${p.log.slice(-lines).join('')}`).join('\n');
  }

  /** A service's own database, for test set-up only (e.g. granting an admin role, as the grant-role CLI does). */
  db(name: keyof typeof DATABASES): string {
    const u = new URL(this.env.databaseUrl);
    u.pathname = `/${DATABASES[name]}`;
    return u.toString();
  }

  private spawn(name: string, port: number, env: Record<string, string>) {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: `${ROOT}services/${name}`,
      env: { ...inherited(), ...env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const proc: Proc = { name, child, log: [] };
    const keep = (b: Buffer) => { proc.log.push(b.toString()); if (proc.log.length > 500) proc.log.shift(); };
    child.stdout!.on('data', keep);
    child.stderr!.on('data', keep);
    child.on('exit', code => { proc.exited = code; });
    this.procs.push(proc);
  }

  private async healthy(name: string, port: number, ms = 90_000) {
    const end = Date.now() + ms;
    const proc = this.procs.find(p => p.name === name)!;
    while (Date.now() < end) {
      if (proc.exited !== undefined) throw new Error(`${name} exited with ${proc.exited} while starting\n${this.logs()}`);
      try {
        const res = await fetch(`http://127.0.0.1:${port}/healthz`);
        if (res.ok) return;
      } catch { /* not listening yet */ }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`${name} not healthy after ${ms} ms\n${this.logs()}`);
  }

  private async freshDatabases() {
    const admin = new pg.Client({ connectionString: this.env.databaseUrl });
    await admin.connect();
    try {
      for (const name of Object.values(DATABASES)) {
        await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        await admin.query(`CREATE DATABASE ${name}`);
      }
    } finally {
      await admin.end();
    }
  }

  private async freshMongo() {
    const client = await MongoClient.connect(this.env.mongoUrl);
    try { for (const db of [MONGO_DB, NOTIFICATION_DB]) await client.db(db).dropDatabase(); } finally { await client.close(); }
  }

  /** Earlier runs' sign-ups count against the gateway's per-IP limits (NFR-SEC-09) in the shared test Redis. */
  private async resetRateLimits() {
    if (!this.env.redisUrl) return;
    const r = new Redis(this.env.redisUrl);
    try {
      const keys = await r.keys('hv:rl:*');
      if (keys.length) await r.del(...keys);
    } finally { r.disconnect(); }
  }

  /** Leftover jobs or events from an earlier run must not reach this one, and the queues must not fill up between runs. */
  private async resetQueues(remove = false) {
    const conn = await amqp.connect(this.env.amqpUrl);
    try {
      for (const q of QUEUES.flatMap(q => [q, `${q}.dead`])) {
        const ch = await conn.createChannel();
        ch.on('error', () => { /* a missing queue closes the channel */ });
        try { await (remove ? ch.deleteQueue(q) : ch.purgeQueue(q)); await ch.close(); } catch { /* not declared yet */ }
      }
    } finally {
      await conn.close();
    }
  }
}

/** The test's environment without service settings (URLs, ports, keys), so only what start() sets configures a service. */
function inherited(): Record<string, string> {
  const skip = /(_URL|_URLS)$|^(PORT|NODE_ENV|LOG_LEVEL|MONGO_DB|MAIL_FROM|CORS_ORIGINS|TRUST_PROXY)$|^(JWT|SMTP|RATE|GENERATION|CONCURRENCY)_?/;
  return Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !skip.test(e[0])));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}
