# ADR-003 Permission revocation with replicated membership
Status: accepted in a stricter form by ADR-030 (2026-12-27): every change, not only delete, approve, share and export, asks project-svc.

Original proposal: Access tokens ~5 min. Membership read model updated by events (normally <1 s). Sensitive actions (delete, approve, share, export) call project-svc directly. realtime-gateway closes sockets on `member.removed`.
