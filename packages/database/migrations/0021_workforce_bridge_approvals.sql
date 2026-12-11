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
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (otp_owner_status = 'approved' AND workforce_owner_status = 'approved' AND expires_at > now()))
);
CREATE INDEX workforce_bridge_requests_status_idx ON workforce_bridge_requests(status, created_at DESC);
CREATE TABLE workforce_bridge_audit (
  id bigserial PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES workforce_bridge_requests(id),
  actor_id uuid REFERENCES users(id),
  event text NOT NULL CHECK (event IN ('requested','otp_approved','otp_rejected','workforce_approved','workforce_rejected','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now()
);
