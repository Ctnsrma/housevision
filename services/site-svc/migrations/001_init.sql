-- site-svc owns requirement versions, site profiles and regional rule sets (HLD 2, 3). Projects are referenced by id only.

-- Regional rules. A version is immutable once written (callers cache by version); a change is a new revision.
CREATE TABLE rule_sets (
  version     text PRIMARY KEY,                 -- '<region>@<revision>', e.g. 'IN-PB@1'
  region      text NOT NULL,
  revision    int  NOT NULL,
  placeholder boolean NOT NULL,
  source      text NOT NULL,
  data        jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region, revision)
);

-- FR-REQ-30: every saved version is kept and never changed.
CREATE TABLE requirement_versions (
  id               uuid PRIMARY KEY,
  project_id       uuid NOT NULL,
  version          int  NOT NULL,
  document         jsonb NOT NULL,
  check_result     jsonb NOT NULL,
  valid            boolean NOT NULL,
  complete         boolean NOT NULL,
  rule_set_version text NOT NULL REFERENCES rule_sets (version),
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);

-- FR-REQ-27: one autosaved draft per project.
CREATE TABLE requirement_drafts (
  project_id uuid PRIMARY KEY,
  document   jsonb NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE site_profiles (
  project_id uuid PRIMARY KEY,
  data       jsonb NOT NULL,                     -- as entered; regional defaults are applied on read (FR-SITE-07)
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  user_id    uuid NOT NULL,
  key        text NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE outbox (
  id              uuid PRIMARY KEY,
  seq             bigserial NOT NULL,
  type            text NOT NULL,
  version         int  NOT NULL,
  envelope        jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_seq_idx ON outbox (seq) WHERE published_at IS NULL;

CREATE TABLE processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);

-- PLACEHOLDER rule sets (CLAUDE.md: setbacks 5/3/3/3 ft are illustrative). Replace with sourced regional bye-law data
-- as a new revision; never edit a published version. Lengths in feet, areas in sq ft, money in paise, SBC in kN/m2.
INSERT INTO rule_sets (version, region, revision, placeholder, source, data) VALUES
('IN@1', 'IN', 1, true, 'PLACEHOLDER: illustrative values for development, not a bye-law', $json$
{
  "setbacks": { "front": 5, "rear": 3, "left": 3, "right": 3 },
  "maxFar": 1.75,
  "minRoomArea": { "bedroom": 100, "guest": 100, "living": 120, "dining": 80, "living_dining": 160, "kitchen": 50,
                   "bathroom": 30, "puja": 16, "study": 64, "store": 25, "balcony": 30, "utility": 25, "stair": 40 },
  "circulationFactor": 1.2,
  "parkingSlotArea": 135,
  "minCostPerSqftPaise": { "rcc_frame": 180000, "load_bearing": 150000, "steel_frame": 220000, "prefab": 160000 },
  "interiorsFactor": 1.35,
  "seismicZone": "III",
  "soilDefaults": {
    "soilType": "unknown",
    "sbcKnPerM2ByType": { "sandy": 100, "clayey": 75, "silty": 75, "gravelly": 150, "rocky": 250, "expansive": 50, "unknown": 50 },
    "groundwaterDepthM": 2
  }
}
$json$),
('IN-PB@1', 'IN-PB', 1, true, 'PLACEHOLDER: illustrative values for development, not a bye-law; seismic zone taken conservatively', $json$
{
  "setbacks": { "front": 5, "rear": 3, "left": 3, "right": 3 },
  "maxFar": 1.75,
  "minRoomArea": { "bedroom": 100, "guest": 100, "living": 120, "dining": 80, "living_dining": 160, "kitchen": 50,
                   "bathroom": 30, "puja": 16, "study": 64, "store": 25, "balcony": 30, "utility": 25, "stair": 40 },
  "circulationFactor": 1.2,
  "parkingSlotArea": 135,
  "minCostPerSqftPaise": { "rcc_frame": 180000, "load_bearing": 150000, "steel_frame": 220000, "prefab": 160000 },
  "interiorsFactor": 1.35,
  "seismicZone": "IV",
  "soilDefaults": {
    "soilType": "unknown",
    "sbcKnPerM2ByType": { "sandy": 100, "clayey": 75, "silty": 75, "gravelly": 150, "rocky": 250, "expansive": 50, "unknown": 50 },
    "groundwaterDepthM": 2
  }
}
$json$);
