-- Customer communications: consent, suppression, templates, segments, campaigns, outbound queue and events.
-- Additive only. Marketing suppression never affects OTP delivery, which does not read these tables.
CREATE TABLE IF NOT EXISTS comm_preferences (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  consent_status text NOT NULL DEFAULT 'none' CHECK (consent_status IN ('none','pending','granted','withdrawn')),
  categories     text[] NOT NULL DEFAULT '{}',
  consent_at     timestamptz,
  consent_source text,
  token          text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS comm_consent_history (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action     text NOT NULL,
  source     text NOT NULL,
  categories text[] NOT NULL DEFAULT '{}',
  ip         inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comm_consent_history_user_idx ON comm_consent_history (user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS comm_suppressions (
  email      citext PRIMARY KEY,
  reason     text NOT NULL CHECK (reason IN ('hard_bounce','complaint','manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS comm_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  locale       text NOT NULL CHECK (locale IN ('en','ar','ru','es','de','zh')),
  subject      text NOT NULL,
  preview_text text NOT NULL DEFAULT '',
  body         text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (name, locale)
);
CREATE TABLE IF NOT EXISTS comm_segments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  filters    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS comm_campaigns (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('marketing','seasonal','announcement')),
  category     text NOT NULL CHECK (category IN ('product','offers','seasonal','newsletter','education','service')),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','scheduled','sending','sent','paused','cancelled')),
  content      jsonb NOT NULL DEFAULT '{}',
  segment      jsonb NOT NULL DEFAULT '{}',
  recurrence   text NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','yearly','hijri_yearly')),
  scheduled_at timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at  timestamptz,
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comm_campaigns_status_idx ON comm_campaigns (status, scheduled_at);
CREATE TABLE IF NOT EXISTS comm_messages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         uuid REFERENCES comm_campaigns(id) ON DELETE CASCADE,
  automation_key      text,
  class               text NOT NULL CHECK (class IN ('lifecycle','marketing','announcement')),
  user_id             uuid REFERENCES users(id) ON DELETE CASCADE,
  email               citext NOT NULL,
  locale              text NOT NULL DEFAULT 'en',
  subject             text NOT NULL,
  html                text NOT NULL,
  body_text           text NOT NULL,
  status              text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','accepted','delivered','bounced','complained','failed','skipped')),
  dedupe_key          text NOT NULL UNIQUE,
  attempts            int NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  error               text,
  accepted_at         timestamptz,
  delivered_at        timestamptz,
  opened_at           timestamptz,
  clicked_at          timestamptz,
  unsubscribed_at     timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comm_messages_queue_idx ON comm_messages (next_attempt_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS comm_messages_campaign_idx ON comm_messages (campaign_id, status);
CREATE INDEX IF NOT EXISTS comm_messages_user_idx ON comm_messages (user_id, class, accepted_at DESC);
CREATE INDEX IF NOT EXISTS comm_messages_provider_idx ON comm_messages (provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS comm_events (
  provider_event_id text PRIMARY KEY,
  message_id        uuid NOT NULL REFERENCES comm_messages(id) ON DELETE CASCADE,
  type              text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS comm_automations (
  key        text PRIMARY KEY,
  enabled    boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS comm_settings (
  id    boolean PRIMARY KEY DEFAULT true CHECK (id),
  value jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO comm_settings (id, value) VALUES (true, '{}') ON CONFLICT DO NOTHING;
-- No role receives this automatically: a Super Admin grants it, and Super Admin always has it.
INSERT INTO permissions (key, description, sensitive) VALUES ('communications.manage', 'Create and send customer communications', true)
ON CONFLICT (key) DO NOTHING;
