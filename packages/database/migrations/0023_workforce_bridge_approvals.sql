-- Dual-owner approval records for a future, narrowly scoped AI Workforce read-only bridge.
-- This migration intentionally does NOT create credentials or grant database access.
CREATE TABLE workforce_bridge_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users(id),
  scope text NOT NULL CHECK (scope = 'aggregate_status_read'),
  policy_version text NOT NULL DEFAULT 'v1',
  otp_owner_status text NOT NULL DEFAULT 'pending' CHECK (otp_owner_status IN ('pending','approved','rejected')),
  workforce_owner_status text NOT NULL DEFAULT 'pending' CHECK (workforce_owner_status IN ('pending','approved','rejected')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','revoked')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  otp_decided_by uuid REFERENCES users(id),
  otp_decided_at timestamptz,
  workforce_decision_ref text,
  workforce_decided_at timestamptz,
  revoked_by uuid REFERENCES users(id),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (otp_owner_status = 'approved' AND workforce_owner_status = 'approved' AND expires_at > now()
          AND otp_decided_by IS NOT NULL AND otp_decided_at IS NOT NULL AND workforce_decision_ref IS NOT NULL AND workforce_decided_at IS NOT NULL)),
  CHECK (status <> 'revoked' OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
CREATE INDEX workforce_bridge_requests_status_idx ON workforce_bridge_requests(status, created_at DESC);
CREATE TABLE workforce_bridge_audit (
  id bigserial PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES workforce_bridge_requests(id),
  actor_id uuid REFERENCES users(id),
  event text NOT NULL CHECK (event IN ('requested','otp_approved','otp_rejected','workforce_approved','workforce_rejected','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Scope, requester and expiry are immutable after creation; terminal states cannot be reopened.
CREATE FUNCTION workforce_bridge_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.scope IS DISTINCT FROM OLD.scope OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.policy_version IS DISTINCT FROM OLD.policy_version THEN
    RAISE EXCEPTION 'workforce_bridge_request_immutable';
  END IF;
  IF OLD.status IN ('rejected','expired','revoked') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'workforce_bridge_terminal_state';
  END IF;
  IF OLD.otp_owner_status <> 'pending' AND NEW.otp_owner_status IS DISTINCT FROM OLD.otp_owner_status THEN
    RAISE EXCEPTION 'workforce_bridge_decision_final';
  END IF;
  IF OLD.workforce_owner_status <> 'pending' AND NEW.workforce_owner_status IS DISTINCT FROM OLD.workforce_owner_status THEN
    RAISE EXCEPTION 'workforce_bridge_decision_final';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workforce_bridge_requests_guard BEFORE UPDATE ON workforce_bridge_requests FOR EACH ROW EXECUTE FUNCTION workforce_bridge_guard();

CREATE FUNCTION workforce_bridge_audit_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'workforce_bridge_audit_is_append_only'; END $$;
CREATE TRIGGER workforce_bridge_audit_no_change BEFORE UPDATE OR DELETE ON workforce_bridge_audit FOR EACH ROW EXECUTE FUNCTION workforce_bridge_audit_append_only();

-- Requests can only be CREATED pending: an approved/expired/revoked row cannot be inserted directly.
CREATE FUNCTION workforce_bridge_insert_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'pending' OR NEW.otp_owner_status <> 'pending' OR NEW.workforce_owner_status <> 'pending'
     OR NEW.otp_decided_by IS NOT NULL OR NEW.workforce_decision_ref IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'workforce_bridge_request_must_start_pending';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workforce_bridge_requests_insert_guard BEFORE INSERT ON workforce_bridge_requests FOR EACH ROW EXECUTE FUNCTION workforce_bridge_insert_guard();

REVOKE ALL ON FUNCTION workforce_bridge_guard(), workforce_bridge_audit_append_only(), workforce_bridge_insert_guard() FROM PUBLIC;
