CREATE TABLE support_outbound_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  ticket_message_id uuid NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  resend_message_id text UNIQUE,
  status text NOT NULL CHECK (status IN ('not_configured','failed','sent','delivered','bounced','complained')),
  last_event text,
  sent_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_outbound_ticket_idx ON support_outbound_emails(ticket_id,created_at DESC);
