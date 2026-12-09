# Inbound support email

The API receives Resend webhook events at `POST /v1/webhooks/resend`. The endpoint verifies the Svix signature against the raw request body using `RESEND_WEBHOOK_SECRET` before processing any event.

## Resend configuration

1. In Resend, open the webhook already used for OTP delivery events (or create one for the production API URL).
2. Set the endpoint to `https://<production-api-host>/v1/webhooks/resend`.
3. Subscribe to `email.received` and `inbox.email.received` for the support inbox, in addition to the existing delivery events.
4. Keep the webhook signing secret in the API's `RESEND_WEBHOOK_SECRET` Production environment variable. Never paste it into chat or commit it.
5. Add a separate Resend API key that can read received message bodies and inbox threads to the API's `RESEND_INBOX_API_KEY` Production environment variable. Do not reuse a send-only transactional key for inbound reads.
6. Ensure Receiving is enabled for the domain/address used by `support@otpprovider.com` and that its MX records are verified.

## Processing and replies

- The webhook event is signature-verified before the API fetches the received message from Resend. Inbound content is fetched with `RESEND_INBOX_API_KEY`, kept separate from the transactional sending key.
- The sender must match an active, email-verified customer account. Matching messages create a ticket and first public message; they appear in the shared Admin/Support ticket system.
- Unmatched senders are retained in `support_inbound_emails` with status `unmatched`; they are not trusted or automatically linked to an account.
- Repeated Resend events are deduplicated by event ID and received email ID.
- Public replies from Support/Admin are saved to the ticket and emailed to the customer's registered address using `RESEND_API_KEY` and `EMAIL_FROM`. Internal notes are never emailed.
- Inbound email content is treated as untrusted text and cannot execute commands or change account data.

## Operational check

After enabling the event, send a message from a verified customer email to `support@otpprovider.com`. Confirm it appears in Admin > Support tickets, reply from the Admin ticket, and verify the reply arrives in the sender's mailbox. No wallet balance or OTP billing is affected by support email.
