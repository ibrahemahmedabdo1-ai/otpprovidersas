-- Per-customer (organization) company branding used in OTP messages.
-- Additive only: no existing table or row is modified.
CREATE TABLE IF NOT EXISTS customer_branding (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  company_name        text NOT NULL CHECK (char_length(company_name) BETWEEN 2 AND 60),
  logo_url            text CHECK (logo_url IS NULL OR (char_length(logo_url) <= 500 AND logo_url LIKE 'https://%')),
  support_email       text CHECK (support_email IS NULL OR char_length(support_email) <= 200),
  website_url         text CHECK (website_url IS NULL OR (char_length(website_url) <= 300 AND website_url LIKE 'https://%')),
  verification_status text NOT NULL DEFAULT 'pending_review'
                      CHECK (verification_status IN ('approved','pending_review','suspended')),
  -- Last values that were allowed to appear in messages. Messages are built from this snapshot only,
  -- so a change that is waiting for review (or suspended) never reaches a recipient.
  approved            jsonb,
  review_reasons      text[] NOT NULL DEFAULT '{}',
  review_note         text,
  reviewed_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_branding_status_idx ON customer_branding (verification_status, updated_at DESC);
