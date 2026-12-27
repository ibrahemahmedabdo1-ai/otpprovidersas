-- Store the authenticated external owner identity on the append-only bridge audit record.
-- Existing historical events remain attributable to their existing actor_id (OTPProvider) or NULL (legacy Workforce callback).
ALTER TABLE workforce_bridge_audit ADD COLUMN actor_ref text;
ALTER TABLE workforce_bridge_audit ADD CONSTRAINT workforce_bridge_audit_actor_ref_format
  CHECK (actor_ref IS NULL OR actor_ref ~ '^[0-9a-f-]{36}$');
