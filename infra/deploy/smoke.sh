#!/usr/bin/env bash
# After a deploy: the site answers over HTTPS with HSTS, HTTP redirects, the API and the gateway answer through it,
# and nothing but 80 and 443 is published (ADR-039). Exits non-zero on the first failure.
. "$(dirname "$0")/lib.sh"
HOST="$(envval HV_DOMAIN)"; PORT="${HV_HTTPS_PORT:-443}"; HTTP_PORT="${HV_HTTP_PORT:-80}"
URL="https://$HOST:$PORT"; K=(); [ -z "${SMOKE_INSECURE:-}" ] || K=(-k)   # -k only for a laptop trial with Caddy's local authority
fail() { echo "smoke: FAIL: $*" >&2; exit 1; }
H="$(curl -sS "${K[@]}" -D - -o /dev/null "$URL/healthz")" || fail "no HTTPS answer from $URL"
grep -q '^HTTP/[0-9.]* 200' <<<"$H" || fail "/healthz: $(head -1 <<<"$H")"
grep -qi '^strict-transport-security: max-age=31536000' <<<"$H" || fail "no HSTS header"
grep -qi '^content-security-policy:' <<<"$H" || fail "no CSP header"
R="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' "http://$HOST:$HTTP_PORT/")" || fail "no HTTP answer"
case "$R" in 30[178]\ https://*) ;; *) fail "HTTP does not redirect to HTTPS: $R" ;; esac
C="$(curl -sS "${K[@]}" -o /dev/null -w '%{http_code}' "$URL/v1/billing/plans")"; [ "$C" = 200 ] || fail "/v1/billing/plans: $C"
C="$(curl -sS "${K[@]}" -o /dev/null -w '%{http_code}' "$URL/v1/projects")"; [ "$C" = 401 ] || fail "/v1/projects without a token: $C, not 401"
# Published ports: only Caddy's, plus Mailpit's and observability's on 127.0.0.1.
P="$(dc ps --format '{{.Service}} {{.Publishers}}' | grep -v '^caddy ' | grep -o 'URL:[^ ]*\|0\.0\.0\.0:[0-9]*\|\[::\]:[0-9]*' || true)"
[ -z "$P" ] || fail "ports published to the world besides Caddy's: $P"
echo "smoke: ok ($URL)"
