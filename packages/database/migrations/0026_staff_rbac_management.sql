-- Multi-role staff access control. Existing accounts are backfilled without changing their current role or status.
INSERT INTO roles(key, name, is_system) VALUES
  ('super_admin', 'Super Admin', true),
  ('admin_staff', 'Admin', true),
  ('support_staff', 'Support', true)
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, is_system = true;

INSERT INTO permissions(key, description, sensitive) VALUES
  ('admin.access', 'Open the OTPProvider Admin panel', false),
  ('support.access', 'Open the OTPProvider Support panel', false),
  ('staff.manage', 'Create and manage staff accounts, roles and permissions', true),
  ('deposits.manage', 'View and process customer deposits', true),
  ('invoices.read', 'View customer invoices', false),
  ('otp_templates.manage', 'Review and manage OTP templates', true),
  ('workforce_bridge.manage', 'Review OTPProvider workforce bridge requests', true),
  ('customers.read', 'View customer accounts', false),
  ('customers.manage', 'Manage customer accounts', true),
  ('users.read', 'View account directory', false),
  ('users.manage', 'Manage account statuses and details', true),
  ('organizations.manage', 'Manage organizations and verification', true),
  ('pricing.manage', 'Manage prices and packages', true),
  ('providers.manage', 'Manage OTP providers', true),
  ('whatsapp.manage', 'Manage WhatsApp gateway settings', true),
  ('routing.manage', 'Manage provider routing', true),
  ('system_map.read', 'View internal system map', false),
  ('tickets.manage', 'Manage support tickets', false),
  ('webhooks.manage', 'Manage webhooks', true),
  ('company.manage', 'Manage company profile', true),
  ('audit.read', 'Read audit events', false),
  ('reconciliation.read', 'Read wallet reconciliation results', false),
  ('approvals.manage', 'Review and decide pending approvals', true),
  ('support.tickets.manage', 'Handle assigned customer support tickets', false),
  ('support.deposits.read', 'View deposit evidence and support status', false),
  ('support.translation.manage', 'Manage support translations', false),
  ('support.packages.read', 'View active customer packages', false)
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description, sensitive = EXCLUDED.sensitive;

-- Keep existing legacy permissions by granting the matching system role to each current staff account.
INSERT INTO staff_assignments(user_id, role_id, granted_by)
SELECT u.id, r.id, u.id
FROM users u JOIN roles r ON r.key = u.role
WHERE u.role IN ('super_admin', 'admin_staff', 'support_staff')
ON CONFLICT (user_id, role_id) DO NOTHING;

INSERT INTO role_permissions(role_id, permission_key)
SELECT r.id, p.key FROM roles r CROSS JOIN permissions p
WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id, permission_key)
SELECT r.id, p.key FROM roles r CROSS JOIN permissions p
WHERE r.key = 'admin_staff' AND p.key NOT LIKE 'support.%' AND p.key <> 'support.access'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id, permission_key)
SELECT r.id, p.key FROM roles r CROSS JOIN permissions p
WHERE r.key = 'support_staff' AND p.key IN ('support.access','support.tickets.manage','support.deposits.read','support.translation.manage','support.packages.read')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS staff_permission_overrides (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_key text NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  effect text NOT NULL CHECK (effect IN ('grant','revoke')),
  granted_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_key)
);
CREATE INDEX IF NOT EXISTS staff_permission_overrides_actor_idx ON staff_permission_overrides(granted_by, updated_at DESC);
