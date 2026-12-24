-- ADR-027. The open review of each project, from collab-svc's review events: the first edit to that design after it
-- was submitted saves a new version, which resets the review (FR-COL-31).
CREATE TABLE review_watch (
  project_id uuid PRIMARY KEY,
  design_id  uuid NOT NULL,
  review_id  uuid NOT NULL,
  version_id uuid NOT NULL
);
CREATE INDEX review_watch_design_idx ON review_watch (design_id);

-- FR-COL-30: set from design.version_approved; versions never change otherwise.
ALTER TABLE design_versions ADD COLUMN approved_at timestamptz, ADD COLUMN approved_review_id uuid;
