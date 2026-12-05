BEGIN;

DO $routing_test$
DECLARE
  v_user uuid;
  v_org uuid;
  v_project uuid;
  v_provider uuid;
  v_candidates integer;
BEGIN
  INSERT INTO users(email, display_name, role, status, email_verified_at)
  VALUES (('route-test-' || gen_random_uuid()::text || '@example.test')::citext, 'Routing test', 'customer', 'active', now())
  RETURNING id INTO v_user;

  INSERT INTO organizations(name, owner_user_id)
  VALUES ('Routing test organization', v_user)
  RETURNING id INTO v_org;

  INSERT INTO projects(organization_id, name)
  VALUES (v_org, 'Routing test project')
  RETURNING id INTO v_project;

  INSERT INTO providers(key, channel, kind, enabled, priority)
  VALUES ('route-test-' || gen_random_uuid()::text, 'email', 'RESEND', true, 10)
  RETURNING id INTO v_provider;

  -- No project rules means the provider remains eligible through the global fallback.
  SELECT count(*) INTO v_candidates
  FROM providers p
  LEFT JOIN project_provider_routes r
    ON r.project_id = v_project AND r.provider_id = p.id AND r.channel = 'email' AND r.enabled = true
  WHERE p.id = v_provider
    AND (NOT EXISTS (SELECT 1 FROM project_provider_routes rr WHERE rr.project_id = v_project AND rr.channel = 'email')
      OR r.provider_id IS NOT NULL);
  IF v_candidates <> 1 THEN RAISE EXCEPTION 'global fallback should keep provider eligible'; END IF;

  INSERT INTO project_provider_routes(project_id, provider_id, channel, enabled, priority, weight, created_by, updated_by)
  VALUES (v_project, v_provider, 'email', true, 5, 80, v_user, v_user);

  SELECT count(*) INTO v_candidates
  FROM providers p
  LEFT JOIN project_provider_routes r
    ON r.project_id = v_project AND r.provider_id = p.id AND r.channel = 'email' AND r.enabled = true
  WHERE p.id = v_provider
    AND (NOT EXISTS (SELECT 1 FROM project_provider_routes rr WHERE rr.project_id = v_project AND rr.channel = 'email')
      OR r.provider_id IS NOT NULL);
  IF v_candidates <> 1 THEN RAISE EXCEPTION 'enabled project rule should keep provider eligible'; END IF;

  UPDATE project_provider_routes SET enabled = false WHERE project_id = v_project AND provider_id = v_provider;

  SELECT count(*) INTO v_candidates
  FROM providers p
  LEFT JOIN project_provider_routes r
    ON r.project_id = v_project AND r.provider_id = p.id AND r.channel = 'email' AND r.enabled = true
  WHERE p.id = v_provider
    AND (NOT EXISTS (SELECT 1 FROM project_provider_routes rr WHERE rr.project_id = v_project AND rr.channel = 'email')
      OR r.provider_id IS NOT NULL);
  IF v_candidates <> 0 THEN RAISE EXCEPTION 'disabled explicit route must fail closed, not fall back globally'; END IF;

  DELETE FROM project_provider_routes WHERE project_id = v_project AND channel = 'email';
  SELECT count(*) INTO v_candidates
  FROM providers p
  LEFT JOIN project_provider_routes r
    ON r.project_id = v_project AND r.provider_id = p.id AND r.channel = 'email' AND r.enabled = true
  WHERE p.id = v_provider
    AND (NOT EXISTS (SELECT 1 FROM project_provider_routes rr WHERE rr.project_id = v_project AND rr.channel = 'email')
      OR r.provider_id IS NOT NULL);
  IF v_candidates <> 1 THEN RAISE EXCEPTION 'removing project rules should restore global fallback'; END IF;
END $routing_test$;

ROLLBACK;
