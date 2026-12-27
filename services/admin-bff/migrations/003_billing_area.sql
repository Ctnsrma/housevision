-- Billing admin actions (plan changes, complimentary plans, refunds; ADR-031) get their own area, for Finance.
ALTER TABLE audit_log DROP CONSTRAINT audit_log_area_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_area_check CHECK (area IN ('content', 'users', 'billing'));
