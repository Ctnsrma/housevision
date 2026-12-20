# ADR-003 Permission revocation with replicated membership
Status: proposed. Access tokens ~5 min. Membership read model updated by events (normally <1 s). Sensitive actions (delete, approve, share, export) call project-svc directly. realtime-gateway closes sockets on `member.removed`.
