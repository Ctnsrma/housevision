export type Upstream = 'identity' | 'project' | 'site' | 'design' | 'estimation' | 'collab' | 'admin' | 'notification' | 'billing' | 'ai' | 'export';

/**
 * Path -> owning service (HLD 2). Ordered: the first match wins, so nested project resources
 * owned by other services come before the generic /v1/projects rule.
 */
export const ROUTES: { pattern: RegExp; upstream: Upstream }[] = [
  { pattern: /^\/v1\/(auth|users|admin\/users)(\/|$)/, upstream: 'identity' },
  { pattern: /^\/v1\/admin\/(audit|overview)(\/|$)/, upstream: 'admin' },
  { pattern: /^\/v1\/projects\/[^/]+\/(requirements|site)(\/|$)/, upstream: 'site' },
  { pattern: /^\/v1\/rule-sets(\/|$)/, upstream: 'site' },
  { pattern: /^\/v1\/projects\/[^/]+\/(design-requests|designs|selected-design)(\/|$)/, upstream: 'design' },
  { pattern: /^\/v1\/(design-requests|designs)(\/|$)/, upstream: 'design' },
  { pattern: /^\/v1\/projects\/[^/]+\/(estimates|prices)(\/|$)/, upstream: 'estimation' },
  { pattern: /^\/v1\/(estimates|price-catalogs)(\/|$)/, upstream: 'estimation' },
  { pattern: /^\/v1\/projects\/[^/]+\/(threads|reviews)(\/|$)/, upstream: 'collab' },
  { pattern: /^\/v1\/(threads|reviews)(\/|$)/, upstream: 'collab' },
  { pattern: /^\/v1\/notifications(\/|$)/, upstream: 'notification' },
  { pattern: /^\/v1\/billing(\/|$)/, upstream: 'billing' },
  { pattern: /^\/v1\/ai(\/|$)/, upstream: 'ai' },
  { pattern: /^\/v1\/exports(\/|$)/, upstream: 'export' },
  { pattern: /^\/v1\/shared\/[^/]+\/design$/, upstream: 'design' }, // the guest view's design (ADR-033)
  { pattern: /^\/v1\/(projects|invitations|share-links|shared)(\/|$)/, upstream: 'project' },
];

export function matchRoute(path: string): Upstream | undefined {
  return ROUTES.find(r => r.pattern.test(path))?.upstream;
}

/** Endpoints reachable without an access token; all get the per-IP auth limit (NFR-SEC-09). */
const PUBLIC = new Set([
  'POST /v1/auth/register', 'POST /v1/auth/login', 'POST /v1/auth/login/two-factor', 'POST /v1/auth/refresh', 'POST /v1/auth/verify-email',
  'POST /v1/auth/password-reset', 'POST /v1/auth/password-reset/confirm',
  'POST /v1/notifications/unsubscribe', // the signed token in the query is the permission (FR-NOT-16)
  'GET /v1/billing/plans', // plan comparison before signing up (FR-BIL-01)
  'POST /v1/billing/webhooks/provider', // the provider's signature is the permission (FR-BIL-09)
]);
/** Token-in-path public endpoints (guest share view, invitation preview/decline). */
const PUBLIC_PATTERNS: RegExp[] = [
  /^GET \/v1\/shared\/[\w-]+$/,
  /^GET \/v1\/shared\/[\w-]+\/design$/,
  /^GET \/v1\/exports\/[\w-]+\/file$/, // the signed query is the permission (FR-EXP-21)
  /^GET \/v1\/invitations\/[\w-]+$/,
  /^POST \/v1\/invitations\/[\w-]+\/decline$/,
];
export const isPublic = (method: string, path: string) => {
  const key = `${method} ${path}`;
  return PUBLIC.has(key) || PUBLIC_PATTERNS.some(p => p.test(key));
};
export const isLogin = (method: string, path: string) => method === 'POST' && path === '/v1/auth/login';
export const isRefresh = (method: string, path: string) => method === 'POST' && path === '/v1/auth/refresh';
