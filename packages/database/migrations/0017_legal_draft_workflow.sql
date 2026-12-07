-- Legal documents: draft -> counsel review recorded -> explicit publication. Additive only.
-- Nothing is published by this migration. Publishing stays impossible until a Super Admin records the
-- legal review (existing CHECK publish_needs_review) and then publishes explicitly.
ALTER TABLE legal_documents
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS published_by uuid REFERENCES users(id);

CREATE OR REPLACE FUNCTION legal_actor_role(p_actor uuid) RETURNS text AS $$
  SELECT role FROM users WHERE id = p_actor AND status = 'active'
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION legal_create_draft(p_actor uuid, p_kind text, p_locale text, p_body text, p_ip inet) RETURNS uuid AS $$
DECLARE v_role text := legal_actor_role(p_actor); v_ver int; v_id uuid;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('super_admin','admin_staff') THEN RAISE EXCEPTION 'not_permitted'; END IF;
  IF p_body IS NULL OR length(btrim(p_body)) < 20 OR length(p_body) > 200000 THEN RAISE EXCEPTION 'invalid_body'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('legal:' || p_kind || ':' || p_locale));
  SELECT coalesce(max(version), 0) + 1 INTO v_ver FROM legal_documents WHERE kind = p_kind AND locale = p_locale;
  INSERT INTO legal_documents(kind, locale, version, body_markdown, created_by) VALUES (p_kind, p_locale, v_ver, p_body, p_actor) RETURNING id INTO v_id;
  INSERT INTO audit_events(actor_id, action, subject_type, subject_id, ip, metadata)
    VALUES (p_actor, 'legal.draft_created', 'legal_document', v_id::text, p_ip, jsonb_build_object('kind', p_kind, 'locale', p_locale, 'version', v_ver));
  RETURN v_id;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION legal_update_draft(p_actor uuid, p_id uuid, p_body text, p_ip inet) RETURNS void AS $$
DECLARE v_role text := legal_actor_role(p_actor); d legal_documents%ROWTYPE;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('super_admin','admin_staff') THEN RAISE EXCEPTION 'not_permitted'; END IF;
  IF p_body IS NULL OR length(btrim(p_body)) < 20 OR length(p_body) > 200000 THEN RAISE EXCEPTION 'invalid_body'; END IF;
  SELECT * INTO d FROM legal_documents WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF d.published_at IS NOT NULL OR d.legal_review_status <> 'template_pending_review' THEN RAISE EXCEPTION 'not_editable'; END IF;
  UPDATE legal_documents SET body_markdown = p_body, updated_at = now() WHERE id = p_id;
  INSERT INTO audit_events(actor_id, action, subject_type, subject_id, ip, metadata)
    VALUES (p_actor, 'legal.draft_updated', 'legal_document', p_id::text, p_ip, jsonb_build_object('kind', d.kind, 'locale', d.locale, 'version', d.version));
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION legal_record_review(p_actor uuid, p_id uuid, p_note text, p_ip inet) RETURNS boolean AS $$
DECLARE d legal_documents%ROWTYPE; v_note text := btrim(coalesce(p_note, ''));
BEGIN
  IF legal_actor_role(p_actor) IS DISTINCT FROM 'super_admin' THEN RAISE EXCEPTION 'not_permitted'; END IF;
  IF length(v_note) < 10 THEN RAISE EXCEPTION 'review_note_required'; END IF;
  SELECT * INTO d FROM legal_documents WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF d.legal_review_status = 'approved' THEN RETURN false; END IF;
  UPDATE legal_documents SET legal_review_status = 'approved', reviewed_by = p_actor, reviewed_at = now(), review_note = left(v_note, 500), updated_at = now() WHERE id = p_id;
  INSERT INTO audit_events(actor_id, action, subject_type, subject_id, ip, metadata)
    VALUES (p_actor, 'legal.review_recorded', 'legal_document', p_id::text, p_ip, jsonb_build_object('kind', d.kind, 'locale', d.locale, 'version', d.version));
  RETURN true;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION legal_publish(p_actor uuid, p_id uuid, p_ip inet) RETURNS boolean AS $$
DECLARE d legal_documents%ROWTYPE;
BEGIN
  IF legal_actor_role(p_actor) IS DISTINCT FROM 'super_admin' THEN RAISE EXCEPTION 'not_permitted'; END IF;
  SELECT * INTO d FROM legal_documents WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF d.published_at IS NOT NULL THEN RETURN false; END IF;
  IF d.legal_review_status <> 'approved' THEN RAISE EXCEPTION 'review_required'; END IF;
  UPDATE legal_documents SET published_at = now(), published_by = p_actor, updated_at = now() WHERE id = p_id;
  INSERT INTO audit_events(actor_id, action, subject_type, subject_id, ip, metadata)
    VALUES (p_actor, 'legal.published', 'legal_document', p_id::text, p_ip, jsonb_build_object('kind', d.kind, 'locale', d.locale, 'version', d.version));
  RETURN true;
END $$ LANGUAGE plpgsql;
