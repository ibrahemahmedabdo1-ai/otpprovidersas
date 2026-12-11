-- SECURITY NOTES: no SECURITY DEFINER function exists. Views run with their OWNER's rights (default security_invoker=off) on purpose, so the
-- reader needs no base-table grant; security_barrier=true stops caller-supplied predicates from being pushed below the grant gate.
-- Base tables must not enable row level security (owner would bypass it) - a test fails if that ever changes.
-- Aggregate-only, read-only views for the AI Workforce bridge.
-- Hard guarantees (enforced by tests/CI):
--   * views expose counts / rates only: no ids, recipients, codes, hashes, emails, names, amounts, balances or keys;
--   * every view returns ZERO rows unless an approved, unexpired, non-revoked dual-owner request exists
--     (so revocation/expiry take effect immediately, with no credential rotation needed);
--   * the NOLOGIN role below gets SELECT on these views and nothing else. No login role/credential is created here.
CREATE SCHEMA IF NOT EXISTS workforce_bridge_read;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'workforce_bridge_reader') THEN
    CREATE ROLE workforce_bridge_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END $$;

CREATE VIEW workforce_bridge_read.grant_state WITH (security_barrier = true) AS
  SELECT EXISTS (SELECT 1 FROM public.workforce_bridge_requests
                  WHERE status = 'approved' AND scope = 'aggregate_status_read'
                    AND otp_owner_status = 'approved' AND workforce_owner_status = 'approved'
                    AND expires_at > now() AND revoked_at IS NULL) AS active;

CREATE VIEW workforce_bridge_read.otp_delivery_daily WITH (security_barrier = true) AS
  SELECT date_trunc('day', d.created_at)::date AS day, r.channel, d.status, count(*)::int AS deliveries
    FROM public.otp_deliveries d JOIN public.otp_requests r ON r.id = d.otp_request_id
   WHERE d.created_at >= now() - interval '30 days'
     AND (SELECT active FROM workforce_bridge_read.grant_state)
   GROUP BY 1, 2, 3;

CREATE VIEW workforce_bridge_read.provider_health_latest WITH (security_barrier = true) AS
  SELECT p.key AS provider, p.channel, p.enabled, p.maintenance, h.status, h.success_rate, h.p95_latency_ms, h.circuit_state, h.checked_at
    FROM public.providers p
    LEFT JOIN LATERAL (SELECT * FROM public.provider_health x WHERE x.provider_id = p.id ORDER BY x.checked_at DESC LIMIT 1) h ON true
   WHERE (SELECT active FROM workforce_bridge_read.grant_state);

CREATE VIEW workforce_bridge_read.ticket_status_summary WITH (security_barrier = true) AS
  SELECT t.status, t.priority, count(*)::int AS tickets,
         (count(*) FILTER (WHERE t.status NOT IN ('resolved','closed') AND t.sla_due_at IS NOT NULL AND t.sla_due_at < now()))::int AS past_sla
    FROM public.tickets t
   WHERE (SELECT active FROM workforce_bridge_read.grant_state)
   GROUP BY 1, 2;

ALTER DEFAULT PRIVILEGES IN SCHEMA workforce_bridge_read REVOKE ALL ON TABLES FROM PUBLIC;
REVOKE ALL ON SCHEMA workforce_bridge_read FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA workforce_bridge_read FROM PUBLIC;
GRANT USAGE ON SCHEMA workforce_bridge_read TO workforce_bridge_reader;
GRANT SELECT ON workforce_bridge_read.otp_delivery_daily, workforce_bridge_read.provider_health_latest, workforce_bridge_read.ticket_status_summary TO workforce_bridge_reader;
-- grant_state is intentionally NOT granted: it is an internal helper.
