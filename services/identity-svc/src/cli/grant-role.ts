// Grant or revoke a platform role. Bootstraps the first admin; there is no API for granting roles yet.
// Usage: DATABASE_URL=... npm run grant-role -w @housevision/identity-svc -- <email> <role> [--revoke]
import pg from 'pg';
import { PLATFORM_ROLES, type PlatformRole } from '@housevision/shared';

const [email, role, flag] = process.argv.slice(2);
if (!email || !PLATFORM_ROLES.includes(role as PlatformRole)) {
  console.error(`usage: grant-role <email> <${PLATFORM_ROLES.join('|')}> [--revoke]`);
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const sql = flag === '--revoke'
  ? 'UPDATE users SET roles = array_remove(roles, $2), updated_at = now() WHERE email = $1 RETURNING roles'
  : 'UPDATE users SET roles = (SELECT array_agg(DISTINCT r) FROM unnest(roles || $2::text) r), updated_at = now() WHERE email = $1 RETURNING roles';
const r = await pool.query(sql, [email.trim().toLowerCase(), role]);
await pool.end();
if (!r.rowCount) { console.error('no such user'); process.exit(1); }
console.log(`roles now: ${r.rows[0].roles.join(', ')} (takes effect at next token refresh, within 5 minutes)`);
