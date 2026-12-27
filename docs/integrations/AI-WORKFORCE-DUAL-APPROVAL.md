# AI Workforce integration — dual approval requirement

Status: DESIGN REQUEST ONLY. No connector enabled and no credentials issued.

OTPProvider must not expose operational data to AI Workforce until the owner separately approves an in-app request inside OTPProvider and the matching request is approved inside AI Workforce.

## Required OTPProvider approval inbox
Add a protected admin inbox card for a read-only integration proposal. Display:
- immutable proposal ID and policy hash;
- requesting application (AI Workforce) and receiving application (OTPProvider);
- exact API origin and requested read-only scopes;
- explicit forbidden operations (OTP send/verify/resend/cancel, customer/PII access, account changes, wallets, deposits, invoices, refunds, ledger, pricing, providers, routing, WhatsApp and all writes);
- expiry and current approval state in both systems.

Only the authenticated owner may approve, reject, or revoke. An AI employee, Sara, staff session, or API key cannot approve on the owner's behalf. A single approval must never activate the connector.

## Two-sided protocol
1. OTPProvider creates/records its approval for proposal_id + policy_hash.
2. AI Workforce creates/records its matching approval.
3. Each side verifies the other side's signed approval through a server-to-server protocol.
4. Connector remains disabled unless both approvals are valid, unexpired, non-revoked, and match exactly.
5. Any scope, origin, credential, or policy change invalidates both approvals.
6. Rejection or revocation on either side disables access.

## Phase 1 allowlist
Only health/readiness and explicitly approved aggregate operational summaries without customer identifiers. Deny every write endpoint and all customer OTP/financial mutations at API authorization middleware. Do not rely on UI hiding or model instructions.

## Credential and audit requirements
Issue a dedicated revocable read-only service credential only after both approvals. Never reuse human admin cookies, MFA, or customer developer keys. Keep credentials server-side. Audit proposal, approvals, activation, each read, failure, rejection, and revocation.

## Go-live gate
Start with synthetic staging data. Production read access requires explicit owner approval in both systems, verified host, health checks, scope enforcement tests, PII-redaction tests, and a demonstrated fail-closed state. WhatsApp customer sending remains disabled.
