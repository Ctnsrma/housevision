-- Security events are tamper-resistant (NFR-SEC-16, ADR-036): no row is changed, and none is deleted
-- except by the cascade when its user is deleted (right to erasure, NFR-PRIV). A cascade runs inside the
-- foreign key's own trigger, so pg_trigger_depth() is above 1 there and exactly 1 for a direct statement.
-- TRUNCATE needs the table owner's privilege, which the service's migration role alone holds.
CREATE FUNCTION security_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'security_events is append-only';
END $$;
CREATE TRIGGER security_events_append_only BEFORE UPDATE OR DELETE ON security_events
  FOR EACH ROW EXECUTE FUNCTION security_events_append_only();
