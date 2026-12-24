-- ADR-027: the review collab-svc last opened for this project, so status events about an older review are ignored.
ALTER TABLE projects ADD COLUMN review_id uuid;
