-- FR-ADM-04/10: who published each revision. NULL for the seeded ones.
ALTER TABLE rule_sets ADD COLUMN created_by uuid;
