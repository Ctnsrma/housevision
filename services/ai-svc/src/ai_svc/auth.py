"""Access tokens issued by identity-svc (EdDSA JWT), verified like createTokenVerifier in @housevision/shared."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

import jwt

from .problems import forbidden, unauthorized

ISSUER = "housevision-identity"
AUDIENCE = "housevision"


@dataclass(frozen=True)
class User:
    user_id: str
    roles: tuple[str, ...]
    account_type: str
    # None = the user's full permission. A scoped token (an AI agent's, e.g. through the MCP adapter) carries the
    # scopes it was granted: AI permission = user permission ∩ token scope ∩ tools offered (CLAUDE.md).
    scope: tuple[str, ...] | None
    token: str

    def require_scope(self, needed: str) -> None:
        if self.scope is not None and needed not in self.scope:
            raise forbidden(f"this token is not allowed {needed}")


Verifier = Callable[[str], User]


def create_verifier(key: Any = None, jwks_url: str | None = None) -> Verifier:
    jwks = jwt.PyJWKClient(jwks_url, cache_keys=True) if key is None and jwks_url else None
    if key is None and jwks is None:
        raise ValueError("create_verifier needs key or jwks_url")

    def verify(token: str) -> User:
        try:
            k = key if key is not None else jwks.get_signing_key_from_jwt(token).key  # type: ignore[union-attr]
            p = jwt.decode(token, k, algorithms=["EdDSA"], issuer=ISSUER, audience=AUDIENCE)
        except Exception as e:  # any failure is the same 401 to the caller
            raise unauthorized("invalid or expired access token") from e
        scope = p.get("scope")
        return User(user_id=p["sub"], roles=tuple(p.get("roles") or ()), account_type=p.get("acct", ""),
                    scope=tuple(scope.split(" ")) if isinstance(scope, str) else None, token=token)

    return verify


def bearer(header: str | None) -> str:
    if not header or not header.startswith("Bearer "):
        raise unauthorized("missing bearer token")
    return header[7:]
