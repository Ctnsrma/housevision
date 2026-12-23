# ADR-024 — Two-factor sign-in, required for admin roles
Status: accepted (2026-12-23)

## Context
FR-IDN-21 lets any user turn on two-factor sign-in. FR-ADM-02 (Must) requires it for every admin account. ADR-023 left this open: admin roles were granted only by the CLI or a Super Admin, and nothing more protected them. Five services check admin roles: identity, site, estimation, admin-bff, and the gateway's routing. Adding a second-factor check to each one would mean five places to get it wrong.

## Decision
- **TOTP (RFC 6238)**, the codes every authenticator app shows: SHA-1, 6 digits, 30-second steps, one step of drift either way. The last accepted step is stored (`two_factor_last_step`), so the same code cannot be used twice. There is no SMS: it costs money, needs a provider, and SIM swaps defeat it. WebAuthn is a later addition.
- **Secrets are encrypted at rest** with AES-256-GCM, stored as `v1:iv:tag:ciphertext`. The key is `TWO_FACTOR_KEY`, 32 bytes in base64, and production refuses to start without it. Development and tests use a fixed key and log a warning. A database dump alone therefore cannot produce codes.
- **Ten single-use recovery codes** (`xxxxx-xxxxx`, about 50 bits each) are shown once and stored as SHA-256 hashes. A hash is enough because the codes are random and long; a password hash would add nothing. The user can create a new set, which voids the old one.
- **Signing in has two steps.** After the right password, `POST /v1/auth/login` returns `{twoFactorRequired, challenge, expiresIn: 300}` instead of tokens. `POST /v1/auth/login/two-factor {challenge, code}` accepts an app code or a recovery code. A challenge is random, stored hashed, lasts 5 minutes, allows 5 attempts and is used once. Every wrong code also counts toward the account lock (FR-IDN-15), so trying codes across many challenges does not help an attacker.
- **Admin roles work only in a two-factor session (FR-ADM-02).** Each session records `two_factor_at`. Access tokens carry the admin roles only when it is set; otherwise the token has just `user`. No other service changed: each one already checks the role in the token. An admin without two-factor can still use the product as a user, and the console sends them to `/account` to set it up. Turning it on upgrades the current session and rotates its tokens, so they need not sign in again.
- **Set-up needs the password; turning off needs the password and a code.** Turning off removes two-factor standing from every session and emails the user. A password reset ends every session but leaves two-factor on, so a stolen inbox is not enough to get in.
- **A Super Admin can reset another user's two-factor** when they lose their phone (`POST /v1/admin/users/{id}/two-factor/reset`, with a reason). It ends the user's sessions, emails them, and is logged as `user.two_factor_reset` in the permanent audit log (ADR-023). Nobody can reset their own two-factor this way.
- **The QR code is drawn in the browser** from the `otpauth://` URL, using the `qrcode` library, so the secret never goes to a third-party image service. The secret is also shown as text, for typing in.

## Consequences
- An admin who loses both their phone and their recovery codes needs another Super Admin to reset it. The last Super Admin in that position needs the `grant-role` CLI plus a database change. That is deliberate.
- Existing admin accounts lose their admin powers until they turn on two-factor. The role is kept, just not active, and the account page says so.
- Changing `TWO_FACTOR_KEY` makes every stored secret unreadable. Rotating the key needs a re-encryption step, which does not exist yet.
