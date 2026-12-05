ALTER TABLE support_inbound_emails
  ADD COLUMN resend_inbox_id text,
  ADD COLUMN resend_thread_id text,
  ADD COLUMN resend_message_id text;
CREATE INDEX support_inbound_thread_idx ON support_inbound_emails(ticket_id,received_at DESC) WHERE resend_thread_id IS NOT NULL;