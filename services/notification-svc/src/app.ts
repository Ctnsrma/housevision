import { createHttpApp, requireAuth, requireRole, unauthorized, z, type AuthUser, type Logger } from '@housevision/shared';
import { TYPES } from './catalog.js';
import type { Config } from './config.js';
import type { DeliveryWorker } from './delivery.js';
import type { Notifier } from './notifier.js';
import { verifyUnsubscribe } from './unsubscribe.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  notifier: Notifier;
  delivery: DeliveryWorker;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/notification-svc.yaml (NFR-SEC-06).
const channel = z.object({ inApp: z.boolean().optional(), email: z.enum(['instant', 'digest', 'off']).optional() }).strict();
const S = {
  list: z.object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    unread: z.enum(['true', 'false']).optional().transform(v => v === 'true'),
  }),
  id: z.object({ notificationId: z.string().uuid() }),
  prefs: z.object({ types: z.partialRecord(z.enum(TYPES), channel) }).strict(),
  token: z.object({ token: z.string().min(1).max(300) }),
};

export function buildApp({ config, logger, verify, notifier, delivery, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  // RFC 8058: mail clients POST "List-Unsubscribe=One-Click" as a form; the token is in the query, the body is ignored.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, _body, done) => done(null, {}));
  const auth = { preHandler: requireAuth(verify) };

  app.register(async v1 => {
    // ---- inbox (FR-NOT-10, 11). Always the caller's own notifications.
    v1.get('/notifications', auth, async req => notifier.list(req.user!.userId, S.list.parse(req.query)));
    v1.get('/notifications/unread-count', auth, async req => notifier.unreadCount(req.user!.userId));
    v1.post('/notifications/:notificationId/read', auth, async req => notifier.markRead(req.user!.userId, S.id.parse(req.params).notificationId));
    v1.post('/notifications/read-all', auth, async req => notifier.markAllRead(req.user!.userId));

    // ---- preferences (FR-NOT-13, 14)
    v1.get('/notifications/preferences', auth, async req => notifier.prefs(req.user!.userId));
    v1.put('/notifications/preferences', auth, async req => notifier.setPrefs(req.user!.userId, S.prefs.parse(req.body).types));

    // ---- one-click unsubscribe from an email (FR-NOT-16): no sign-in, the signed token is the permission
    v1.post('/notifications/unsubscribe', async req => {
      const t = verifyUnsubscribe(config.UNSUBSCRIBE_SECRET, S.token.parse(req.query).token);
      if (!t) throw unauthorized('this unsubscribe link is not valid');
      return notifier.unsubscribe(t.userId, t.type);
    });

    // ---- emails that failed for good (FR-NOT-22)
    v1.get('/notifications/deliveries/failed', { preHandler: [requireAuth(verify), requireRole('support', 'super_admin')] }, async () => delivery.failed());
  }, { prefix: '/v1' });

  return app;
}
