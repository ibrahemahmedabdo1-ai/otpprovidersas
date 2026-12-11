# AI Workforce dual-owner bridge (disabled by default)

This change adds an approval ledger only. It does **not** create a database login, issue a token, or expose an OTPProvider data endpoint.

## Routes
- `POST /v1/admin/workforce-bridge/requests` — Super Admin + completed MFA creates a 24-hour request for the fixed `aggregate_status_read` scope.
- `GET /v1/admin/workforce-bridge/requests` — list requests (Super Admin + MFA).
- `POST /v1/admin/workforce-bridge/requests/:id/decision` — OTPProvider owner decision. Approval is rejected until the workforce owner decision is present.
- `POST /v1/internal/workforce-bridge/:id/decision` — signed callback from AI Workforce.

## Required secret
Set `WORKFORCE_BRIDGE_SECRET` as the same high-entropy random secret in both server environments using the hosting secret manager. Never commit it or send it in chat. The callback signs `requestId.decision.timestampMs` with HMAC-SHA256 and is limited to a five-minute timestamp window. The callback is HTTPS-only on the Workforce side.

## Important limitation
Even after both owners approve, the request remains an approval record only: `credentialIssued=false`. Credential provisioning, aggregate-only SQL views, read-only database grants, revocation endpoint, and employee read tasks are deliberately not included in this change. Do not enable production reads until those are implemented and tested separately.

## Aggregate read layer (migration 0024) — test environment first
`workforce_bridge_read` exposes three count-only views (`otp_delivery_daily`, `provider_health_latest`, `ticket_status_summary`). Each returns zero rows unless an approved, unexpired, non-revoked dual-owner request exists, so revocation and expiry close the data path immediately. The `NOLOGIN` role `workforce_bridge_reader` has `SELECT` on those three views only; no login role or credential is created by the migration. Credential provisioning remains a separate, reviewed production step and is **not** performed.
Excluded by design: OTP codes/hashes, recipients, customer or user data, ticket text, keys/config, balances, ledger or prices.
