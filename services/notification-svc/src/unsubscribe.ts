import { createHmac, timingSafeEqual } from 'node:crypto';
import { isType, type NotificationType } from './catalog.js';

/**
 * One-click unsubscribe tokens (FR-NOT-16): `<userId>.<type>.<hmac>`, signed with UNSUBSCRIBE_SECRET. They do not
 * expire: a link in an old email must still work, and all it can do is turn one type of email off for one user.
 */
const mac = (secret: string, payload: string) => createHmac('sha256', secret).update(`unsubscribe:${payload}`).digest('base64url');

export function signUnsubscribe(secret: string, userId: string, type: NotificationType): string {
  const payload = `${userId}.${type}`;
  return `${payload}.${mac(secret, payload)}`;
}

export function verifyUnsubscribe(secret: string, token: string): { userId: string; type: NotificationType } | undefined {
  const m = /^([0-9a-f-]{36})\.([a-z_]+)\.([\w-]+)$/.exec(token);
  if (!m || !isType(m[2])) return undefined;
  const want = Buffer.from(mac(secret, `${m[1]}.${m[2]}`)), got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return undefined;
  return { userId: m[1], type: m[2] };
}
