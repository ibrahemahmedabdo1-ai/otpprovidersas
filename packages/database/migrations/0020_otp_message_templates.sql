CREATE TABLE otp_message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','ar','ru','es','de','zh')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  subject text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  is_default boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users(id),
  reviewed_by uuid REFERENCES users(id),
  review_note text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT otp_template_subject_length CHECK (char_length(subject) <= 160)
);
CREATE INDEX otp_templates_project_idx ON otp_message_templates(project_id,channel,locale,status,created_at DESC);
CREATE UNIQUE INDEX otp_templates_one_default_idx ON otp_message_templates(project_id,channel,locale) WHERE is_default=true AND status='approved';
