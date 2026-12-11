-- SECURITY NOTES: no SECURITY DEFINER function exists. Views run with their OWNER's rights intentionally;
-- security_barrier=true prevents caller predicates from being pushed below the approval gate.
-- Base tables must not enable RLS (owner-run views bypass it); CI fails if that changes.
-- Aggregate-only output. Small groups (<3 rows) are suppressed to reduce singling-out risk.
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

-- Only day/channel/status/count; suppress buckets smaller than k=3.
CREATE VIEW workforce_bridge_read.otp_delivery_daily WITH (security_barrier = true) AS
  SELECT date_trunc('day', d.created_at)::date AS day, r.channel, d.status, count(*)::int AS deliveries
    FROM public.otp_deliveries d JOIN public.otp_requests r ON r.id = d.otp_request_id
   WHERE d.created_at >= now() - interval '30 days'
     AND (SELECT active FROM workforce_bridge_read.grant_state)
   GROUP BY 1, 2, 3
  HAVING count(*) >= 3;

-- One row of fleet-wide counts; never expose provider names, keys, IDs, channels or per-provider metrics.
CREATE VIEW workforce_bridge_read.provider_health_latest WITH (security_barrier = true) AS
  WITH latest AS (
    SELECT p.id, p.enabled, p.maintenance, h.status, h.circuit_state
      FROM public.providers p
      LEFT JOIN LATERAL (SELECT x.status, x.circuit_state FROM public.provider_health x
                          WHERE x.provider_id = p.id ORDER BY x.checked_at DESC LIMIT 1) h ON true
  ), classified AS (
    SELECT CASE
      WHEN maintenance THEN 'maintenance'
      WHEN enabled AND status = 'healthy' AND circuit_state = 'closed' THEN 'healthy'
      ELSE 'unhealthy'
    END AS health_bucket
    FROM latest
  )
  SELECT count(*)::int AS total_providers,
         count(*) FILTER (WHERE health_bucket = 'healthy')::int AS healthy,
         count(*) FILTER (WHERE health_bucket = 'unhealthy')::int AS unhealthy,
         count(*) FILTER (WHERE health_bucket = 'maintenance')::int AS maintenance
    FROM classified
   WHERE (SELECT active FROM workforce_bridge_read.grant_state)
  HAVING count(*) >= 1;

-- Only status/priority/count; suppress small groups (<3).
CREATE VIEW workforce_bridge_read.ticket_status_summary WITH (security_barrier = true) AS
  SELECT t.status, t.priority, count(*)::int AS tickets
    FROM public.tickets t
   WHERE (SELECT active FROM workforce_bridge_read.grant_state)
   GROUP BY 1, 2
  HAVING count(*) >= 3;

ALTER DEFAULT PRIVILEGES IN SCHEMA workforce_bridge_read REVOKE ALL ON TABLES FROM PUBLIC;
REVOKE ALL ON SCHEMA workforce_bridge_read FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA workforce_bridge_read FROM PUBLIC;
GRANT USAGE ON SCHEMA workforce_bridge_read TO workforce_bridge_reader;
GRANT SELECT ON workforce_bridge_read.otp_delivery_daily, workforce_bridge_read.provider_health_latest, workforce_bridge_read.ticket_status_summary TO workforce_bridge_reader;
-- grant_state is intentionally NOT granted: it is an internal helper.
