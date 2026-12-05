-- Per-project provider allowlists and deterministic preference order.
-- No existing project is changed: projects without rows keep the existing global provider priority.
CREATE TABLE project_provider_routes (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  enabled boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 10000),
  weight integer NOT NULL DEFAULT 100 CHECK (weight BETWEEN 0 AND 10000),
  created_by uuid REFERENCES users(id),
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, provider_id),
  CONSTRAINT project_provider_route_channel_provider_unique UNIQUE (project_id, channel, provider_id)
);
CREATE INDEX project_provider_routes_lookup_idx
  ON project_provider_routes(project_id, channel, enabled, priority, weight DESC);
