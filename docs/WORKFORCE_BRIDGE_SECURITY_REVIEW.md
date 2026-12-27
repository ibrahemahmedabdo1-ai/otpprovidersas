# Security review — migrations 0023 / 0024 (workforce bridge)

## Scope and environment
Independent review of PostgreSQL view security, RLS, function privileges, search_path, grant gating, aggregate minimization and bypass paths. Validation is performed only on disposable local PostgreSQL 16 databases. Production was not touched; no production login role, credential, secret, migration, merge or deployment was created.

## Final public view contract
All three views are gated by an approved, unexpired, non-revoked dual-owner request. Revocation or expiry makes them return no rows immediately.

| View | Exposed columns | Suppression / semantics |
|---|---|---|
| otp_delivery_daily | day, channel, status, deliveries | Last 30 days; only groups with at least 3 deliveries (k=3) |
| provider_health_latest | total_providers, healthy, unhealthy, maintenance | One fleet-wide aggregate row; no provider identity, channel, key, ID or per-provider metric |
| ticket_status_summary | status, priority, tickets | Only groups with at least 3 tickets (k=3) |

No customer identifiers, recipient data, OTP codes/hashes, ticket text, provider names/keys, config, balances, ledger data, monetary values or employee/customer data are exposed.

### Classification
A provider is classified as maintenance when its maintenance flag is set; healthy only when enabled, latest health status is healthy, and circuit state is closed; otherwise unhealthy. Counts are fleet-wide only.

### Small-group disclosure
OTP delivery and ticket groups smaller than three are suppressed. This reduces direct singling-out risk but is not formal differential privacy: repeated queries, overlapping dimensions, or auxiliary knowledge may still permit inference. The views intentionally expose no customer dimension. Reassess k and query frequency before any wider deployment.

## Security controls
- Views use `security_barrier=true`; the grant gate is applied before caller-supplied predicates.
- Views execute with owner privileges intentionally; the reader receives no base-table privileges. This bypasses RLS, so referenced tables must remain without RLS until a deliberate security-invoker redesign. CI asserts the current condition.
- No `SECURITY DEFINER` functions exist in this bridge.
- Trigger functions pin `search_path = pg_catalog`; PUBLIC execute is revoked.
- PUBLIC has no schema/table grants; `workforce_bridge_reader` is NOLOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION and receives SELECT on exactly the three public views. Internal `grant_state` is not granted.
- No credentials or login role are created by migrations.

## Test coverage
The PostgreSQL suite verifies:
1. No grant / one-sided grant / expired / revoked grant returns no rows.
2. Both owner approvals open the views, while the views return only the exact column contract above.
3. OTP and ticket groups with fewer than three records are suppressed.
4. Provider health is returned as one fleet-wide aggregate only.
5. Seeded recipient/hash/code, ticket subject, email, provider key/config and other sentinel values do not appear.
6. Reader cannot access base tables, internal grant helper, writes, DDL, role changes or elevated functions.
7. Security-barrier, function search_path, PUBLIC ACL and RLS assumptions are checked.
8. A genuine temporary LOGIN identity (not only SET ROLE) is tested for permitted view reads and denied base-table/write/role-escape access.

The tests use a disposable local PostgreSQL instance; CI must run the same migration and PostgreSQL test suite serially (`--test-concurrency=1`) because the bridge tests share a database.

## Residual risks / operational reservations
- A database owner or superuser can disable triggers or alter grants. The production application role must not own bridge tables or be superuser; monitor DDL/ownership changes.
- Timing and the presence/absence of rows reveal whether a grant is active; this is inherent in the requested gated interface.
- PostgreSQL metadata such as view definitions may reveal schema object names. A future LOGIN role should have a connection limit, statement timeout and temp_file_limit; do not grant database ownership or membership in privileged roles.
- This is not a formal privacy guarantee. k=3 suppression reduces small-cell disclosure but does not prevent all inference from repeated or correlated aggregates.
- Production role provisioning, connection secret, migrations, and employee read tasks are separate steps requiring a new explicit review.

## Not done
No production migration, no production role or credential, no secret configuration, no employee live read connection, no merge of PR #118 or #37, and no deployment.
