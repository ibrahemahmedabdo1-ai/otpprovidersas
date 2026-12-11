# Security review — migrations 0023 / 0024 (workforce bridge)

Scope: PostgreSQL view security, RLS, SECURITY INVOKER/DEFINER, privileges, search_path, grant gating, bypass paths.
Environment: disposable local PostgreSQL 16.15 (`otp_test`, `bridge2_test`), all 24 migrations applied. **Production was not touched; no credential or login role was created for production.** The temporary LOGIN roles used below exist only in the throw-away databases and were dropped.

## Result summary
| # | Check | Result |
|---|-------|--------|
| 1 | Owners and ACLs | Views owned by the migration owner; reader has `SELECT` on 3 views only; PUBLIC has nothing |
| 2 | RLS / DEFINER / INVOKER | No RLS on referenced tables; no `SECURITY DEFINER` anywhere; views run with owner rights by design (documented) |
| 3 | PUBLIC revokes, search_path | Done after review (finding F2/F3) |
| 4 | No data without grant / expired / revoked | Pass (tests + manual) |
| 5 | Alternate paths / forging approvals | One finding (F2) fixed; one reservation (R1) |
| 6 | Real limited PostgreSQL identity | Pass |
| 7 | Leakage via results, errors, timing | Pass with reservations R2, R3 |

## Findings fixed in this review
- **F1 (defense in depth)** Views lacked `security_barrier`. Without it a caller-supplied predicate may be pushed below the grant gate. Manual probes showed no leak at that point (the gate was a One-Time Filter), but this was planner-dependent. Fixed: `WITH (security_barrier = true)` on all views; the plan now shows the caller predicate applied *above* the gate (`Subquery Scan ... Filter` over the gated aggregate).
- **F2 (integrity)** A principal with INSERT on `workforce_bridge_requests` could create a row directly as `approved`/`approved`/`approved`; an UPDATE could set both owner statuses without evidence. Fixed: BEFORE INSERT trigger forces `pending`; the approved CHECK now requires `otp_decided_by`, `otp_decided_at`, `workforce_decision_ref`, `workforce_decided_at`; revoked requires `revoked_at` and `revoked_by`.
- **F3 (hardening)** Trigger functions had no pinned `search_path` and PUBLIC `EXECUTE`. Fixed: `SET search_path = pg_catalog`, EXECUTE revoked from PUBLIC; default privileges for the schema revoke PUBLIC table rights.

## Reservations (not fixable in these migrations)
- **R1 Insider with DB write on `workforce_bridge_requests`.** F2 raises the bar (forged rows must carry decider evidence and pass triggers) but a role that can disable triggers or is the table owner can always forge a grant. Mitigation is operational: the application role must not be superuser/owner of these tables in production, and production DDL/ownership changes are alert-worthy. The dual approval protects against a compromised *application path*, not a compromised DB superuser.
- **R2 Timing.** Median wall time (including psql connect) was 25.6 ms with no grant vs 38.5 ms with a grant. The caller can already tell the two states apart from the empty result, so no additional information is exposed, but timing does reveal approximate data volume.
- **R3 Metadata.** The reader can read view definitions (base table/column names) and may create TEMP tables (database default `TEMP` for PUBLIC). Give any future login role `CONNECTION LIMIT`, `statement_timeout`, and `temp_file_limit`.
- **R4 RLS.** Views run as owner, which bypasses RLS. No referenced table has RLS today; a test now fails if that changes, forcing a review.
- **R5 Provisioning.** The future LOGIN role must be created with SQL as an `INHERIT` member of `workforce_bridge_reader` (a `NOINHERIT` member gets "permission denied"). On Neon, do not create it from the console (console roles join `neon_superuser`).

## Manual experiments (real LOGIN role, not SET ROLE; before hardening, local DB)
Command pattern: `psql "postgres://sec_reviewer_login@.../otp_test" -Atc "<SQL>"`
| SQL as limited login | Actual result |
|---|---|
| `select current_user, session_user, rolsuper` | `workforce_bridge_reader|sec_reviewer_login|f` |
| `select count(*) from public.tickets` / `otp_requests` / `workforce_bridge_requests` | `ERROR: permission denied for table ...` |
| `select count(*) from workforce_bridge_read.grant_state` | `permission denied for view grant_state` |
| `create table public.x(a int)` / `create function public.f()` | `permission denied for schema public` |
| `create schema evil` | `permission denied for database` |
| `create temp table t(a int)` | succeeded (reservation R3) |
| `set role postgres` / `set session authorization postgres` | `permission denied` |
| `select * from pg_stats where tablename in ('tickets','otp_requests','providers')` | 0 rows |
| `select pg_read_file('/etc/passwd')` / `copy (select 1) to program 'id'` | `permission denied` |
| `select workforce_bridge_guard()` | `trigger functions can only be called as triggers` |
| `select count(*) from workforce_bridge_read.otp_delivery_daily` (no grant) | `0` |
| `... ticket_status_summary where status::int > 0` (no grant; tickets contain `open`) | 0 rows, no cast error (predicate not evaluated) |
| same for `otp_delivery_daily` and `provider_health_latest` | 0 rows, no error |
| Catalog checks | owners `postgres`; ACLs `workforce_bridge_reader=r/postgres` on 3 views only; `grant_state` not granted; no function has `prosecdef`; no table has RLS |

## Automated tests (all in repo, CI runs them against Postgres with `--test-concurrency=1`)
`workforce-bridge.pg.test.ts` (9) – roles/MFA, create, one-sided approvals, both approvals, rejection, invalid payloads, expiry, revocation, DB guards (immutability, terminal states, append-only audit).
`bridge-signature.test.ts` (6) – valid, second-resolution timestamps, wrong secret / tampered decision / other id, ±5 min window, fail-closed on missing/malformed input, secret never in verdict.
`workforce-bridge-read.pg.test.ts` (15) – no grant → 0 rows; one-sided approval → 0 rows; both approvals → aggregates, no leaked sentinel values (`SECRET`, subject, email, `api_key`); no sensitive column names; base tables denied; writes/DDL/ALTER ROLE denied; role attributes; revocation closes path immediately; expiry closes path; **forged INSERT / evidence-less UPDATE / actor-less revoke rejected**; **security properties** (no DEFINER, pinned search_path, barrier views, no RLS, nothing for PUBLIC); **genuine LOGIN identity** (no base tables, no writes, no role escape, no data in error text, hostile predicates return 0 rows without a grant, `pg_stats` empty).
Final local run: 39/39 pass (twice); backend suite 149 pass, 0 fail.

## Not done by design
No production migration, no credential, no merge of PR #118 or #37. Credential provisioning, connection limits and an alert on bridge-table DDL remain separate, reviewed steps.
