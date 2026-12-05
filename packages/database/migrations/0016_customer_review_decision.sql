-- Atomic, idempotent Admin decision on a customer organization review (live-sending approval).
-- Additive only: one new function. Never touches wallets, ledger, balances or user status.
-- Approval is NOT payment confirmation and does not bypass email verification.
CREATE OR REPLACE FUNCTION admin_decide_customer_review(p_org uuid, p_admin uuid, p_decision text, p_note text, p_ip inet)
RETURNS TABLE(changed boolean, new_status text, previous_status text) AS $$
DECLARE
  v_role text; v_owner uuid; v_verified timestamptz; v_ustatus text;
  v_latest customer_verifications%ROWTYPE; v_note text; v_prev text; v_id uuid;
BEGIN
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  SELECT role INTO v_role FROM users WHERE id = p_admin AND status = 'active';
  IF v_role IS NULL OR v_role NOT IN ('super_admin','admin_staff') THEN RAISE EXCEPTION 'not_permitted'; END IF;

  SELECT o.owner_user_id INTO v_owner FROM organizations o WHERE o.id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organization_not_found'; END IF;
  SELECT u.email_verified_at, u.status INTO v_verified, v_ustatus FROM users u WHERE u.id = v_owner AND u.role = 'customer';
  IF NOT FOUND THEN RAISE EXCEPTION 'organization_not_found'; END IF;

  v_note := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  IF p_decision = 'approved' AND (v_verified IS NULL OR v_ustatus <> 'active') THEN RAISE EXCEPTION 'email_not_verified'; END IF;
  IF p_decision = 'rejected' AND (v_note IS NULL OR length(v_note) < 3) THEN RAISE EXCEPTION 'reason_required'; END IF;

  SELECT * INTO v_latest FROM customer_verifications WHERE organization_id = p_org ORDER BY created_at DESC, id DESC LIMIT 1;
  v_prev := coalesce(v_latest.status, 'none');
  IF v_prev = p_decision THEN
    RETURN QUERY SELECT false, p_decision, v_prev; RETURN;
  END IF;

  IF v_prev IN ('pending','needs_info') THEN
    UPDATE customer_verifications SET status = p_decision, reviewed_by = p_admin, reviewed_at = now(), note = v_note WHERE id = v_latest.id;
    v_id := v_latest.id;
  ELSE
    INSERT INTO customer_verifications(organization_id, status, reviewed_by, reviewed_at, note)
      VALUES (p_org, p_decision, p_admin, now(), v_note) RETURNING id INTO v_id;
  END IF;

  INSERT INTO audit_events(actor_id, action, subject_type, subject_id, ip, metadata)
    VALUES (p_admin, 'customer.review_' || p_decision, 'organization', p_org::text, p_ip,
            jsonb_build_object('verificationId', v_id, 'before', v_prev, 'after', p_decision, 'hasNote', v_note IS NOT NULL));
  RETURN QUERY SELECT true, p_decision, v_prev;
END;
$$ LANGUAGE plpgsql;
