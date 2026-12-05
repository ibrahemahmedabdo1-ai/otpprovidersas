-- Durable inbound support email deduplication and audit trail.
CREATE TABLE support_inbound_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resend_email_id text NOT NULL UNIQUE,
  resend_event_id text NOT NULL UNIQUE,
  from_email text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL DEFAULT '',
  ticket_id uuid REFERENCES tickets(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'unmatched' CHECK (status IN ('matched','unmatched','ignored')),
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_inbound_emails_status_idx ON support_inbound_emails(status,received_at DESC);
