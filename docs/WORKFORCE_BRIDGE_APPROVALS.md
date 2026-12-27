# AI Workforce dual-owner bridge (disabled by default)

This change adds an approval ledger only. It does **not** create a database login, issue a token, or expose an OTPProvider data endpoint.

## Routes
- `POST /v1/admin/workforce-bridge/requests` — Super Admin + completed MFA creates a 24-hour request for the fixed `aggregate_status_read` scope.
- `GET /v1/admin/workforce-bridge/requests` — list requests (Super Admin + MFA).
- `POST /v1/admin/workforce-bridge/requests/:id/decision` — OTPProvider owner decision. Approval is rejected until the workforce owner decision is present.
- `POST /v1/internal/workforce-bridge/:id/decision` — signed callback from AI Workforce.

## Required server-only configuration
- Set `WORKFORCE_BRIDGE_SECRET` as the same high-entropy random secret in both server environments using the hosting secret manager.
- Set `WORKFORCE_OWNER_USER_ID` in **both** services to the exact immutable UUID of the active AI Workforce owner account. OTPProvider rejects callbacks whose signed `actorRef` does not exactly match this configured UUID.
- In AI Workforce set `WORKFORCE_OWNER_TOTP_SECRET` to the owner authenticator Base32 seed and `OTPPROVIDER_API_BASE_URL` to the API service origin. The owner must enter a fresh six-digit TOTP code for each approve/reject decision. The application access PIN alone is not sufficient.
- Keep all values server-side; never commit them, expose them to browser code, or send them in chat.

The callback signs `requestId.decision.actorRef.timestampMs` with HMAC-SHA256 and is limited to a five-minute timestamp window. OTPProvider verifies both the signature and the configured owner UUID.

The Workforce API also verifies that the configured UUID is an active `wf_users` owner, has active owner membership in **Code Empire**, and that the **OTPProvider** project is active under that company. It does not rely on the archived legacy `otpprovider` company record. It writes an owner decision audit event on the Workforce side; OTPProvider writes the immutable `workforce_bridge_audit` entry and a matching platform audit event. Missing or mismatched owner configuration fails closed.

## Important limitation
Even after both owners approve, the request remains an approval record only: `credentialIssued=false`. Credential provisioning, aggregate-only SQL views, read-only database grants, revocation endpoint, and employee read tasks are deliberately not included in this change. Do not enable production reads until those are implemented and tested separately.

## Aggregate read layer (migration 0024) — test environment first
`workforce_bridge_read` exposes three count-only views (`otp_delivery_daily`, `provider_health_latest`, `ticket_status_summary`). Each returns zero rows unless an approved, unexpired, non-revoked dual-owner request exists, so revocation and expiry close the data path immediately. The `NOLOGIN` role `workforce_bridge_reader` has `SELECT` on those three views only; no login role or credential is created by the migration. Credential provisioning remains a separate, reviewed production step and is **not** performed.
Excluded by design: OTP codes/hashes, recipients, customer or user data, ticket text, keys/config, balances, ledger or prices.
