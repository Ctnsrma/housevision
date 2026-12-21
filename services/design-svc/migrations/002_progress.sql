-- FR-GEN-03: the furthest progress heard from generation-worker (generation.progress is ephemeral, not deduplicated).
ALTER TABLE design_requests ADD COLUMN progress jsonb;
