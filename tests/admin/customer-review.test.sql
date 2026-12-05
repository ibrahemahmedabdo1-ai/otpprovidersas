\set ON_ERROR_STOP on
\set QUIET on
BEGIN;
INSERT INTO users(email,role,status,mfa_required,email_verified_at) VALUES
 ('c-ok@x.co','customer','active',false,now()), ('c-pend@x.co','customer','pending',false,NULL),
 ('adm@x.co','admin_staff','active',true,now()), ('sup@x.co','support_staff','active',true,now()), ('root@x.co','super_admin','active',true,now());
SELECT id AS ok   FROM users WHERE email='c-ok@x.co' \gset
SELECT id AS pend FROM users WHERE email='c-pend@x.co' \gset
SELECT id AS adm  FROM users WHERE email='adm@x.co' \gset
SELECT id AS sup  FROM users WHERE email='sup@x.co' \gset
INSERT INTO organizations(name,owner_user_id) VALUES ('OK',:'ok'),('PEND',:'pend');
SELECT id AS o_ok   FROM organizations WHERE owner_user_id=:'ok' \gset
SELECT id AS o_pend FROM organizations WHERE owner_user_id=:'pend' \gset
INSERT INTO wallets(organization_id) VALUES (:'o_ok'),(:'o_pend');
UPDATE wallets SET paid_micro_usd=5000000 WHERE organization_id=:'o_ok';
INSERT INTO customer_verifications(organization_id,status,use_case) VALUES (:'o_ok','pending','Sending login codes for my app');

DO $$
DECLARE r record; n int; bal_before bigint; bal_after bigint; v_ok uuid; v_adm uuid; v_sup uuid; v_pend uuid; o_ok uuid; o_pend uuid;
BEGIN
  SELECT id INTO v_ok FROM users WHERE email='c-ok@x.co'; SELECT id INTO v_adm FROM users WHERE email='adm@x.co';
  SELECT id INTO v_sup FROM users WHERE email='sup@x.co'; SELECT id INTO v_pend FROM users WHERE email='c-pend@x.co';
  SELECT id INTO o_ok FROM organizations WHERE owner_user_id=v_ok; SELECT id INTO o_pend FROM organizations WHERE owner_user_id=v_pend;
  SELECT paid_micro_usd INTO bal_before FROM wallets WHERE organization_id=o_ok;

  -- Support cannot decide; customers cannot approve themselves
  BEGIN PERFORM admin_decide_customer_review(o_ok, v_sup, 'approved', NULL, NULL); RAISE EXCEPTION 'support approved'; EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'not_permitted' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_decide_customer_review(o_ok, v_ok, 'approved', NULL, NULL); RAISE EXCEPTION 'customer approved self'; EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'not_permitted' THEN RAISE; END IF; END;
  -- Unverified email cannot be approved
  BEGIN PERFORM admin_decide_customer_review(o_pend, v_adm, 'approved', NULL, NULL); RAISE EXCEPTION 'unverified approved'; EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'email_not_verified' THEN RAISE; END IF; END;
  -- Rejection needs a reason
  BEGIN PERFORM admin_decide_customer_review(o_ok, v_adm, 'rejected', ' ', NULL); RAISE EXCEPTION 'no reason'; EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'reason_required' THEN RAISE; END IF; END;

  -- Approve once -> changed; again -> idempotent no-op, no duplicate rows
  SELECT * INTO r FROM admin_decide_customer_review(o_ok, v_adm, 'approved', 'documents checked', '203.0.113.5');
  IF NOT r.changed OR r.previous_status <> 'pending' THEN RAISE EXCEPTION 'first approve %', r; END IF;
  SELECT * INTO r FROM admin_decide_customer_review(o_ok, v_adm, 'approved', NULL, NULL);
  IF r.changed THEN RAISE EXCEPTION 'duplicate approve changed'; END IF;
  SELECT count(*) INTO n FROM customer_verifications WHERE organization_id=o_ok; IF n <> 1 THEN RAISE EXCEPTION 'rows=%', n; END IF;
  SELECT count(*) INTO n FROM customer_verifications WHERE organization_id=o_ok AND status='approved' AND reviewed_by=v_adm AND reviewed_at IS NOT NULL; IF n <> 1 THEN RAISE EXCEPTION 'reviewer not recorded'; END IF;
  SELECT count(*) INTO n FROM audit_events WHERE action='customer.review_approved' AND subject_id=o_ok::text AND actor_id=v_adm; IF n <> 1 THEN RAISE EXCEPTION 'audit rows=%', n; END IF;

  -- Reject (revoke) keeps history and account
  SELECT * INTO r FROM admin_decide_customer_review(o_ok, v_adm, 'rejected', 'policy violation', NULL);
  IF NOT r.changed OR r.previous_status <> 'approved' THEN RAISE EXCEPTION 'reject %', r; END IF;
  SELECT count(*) INTO n FROM customer_verifications WHERE organization_id=o_ok; IF n <> 2 THEN RAISE EXCEPTION 'history rows=%', n; END IF;
  SELECT count(*) INTO n FROM users WHERE id=v_ok AND status='active'; IF n <> 1 THEN RAISE EXCEPTION 'user changed'; END IF;

  -- Wallet and ids untouched
  SELECT paid_micro_usd INTO bal_after FROM wallets WHERE organization_id=o_ok;
  IF bal_after <> bal_before THEN RAISE EXCEPTION 'balance changed'; END IF;
  SELECT count(*) INTO n FROM wallets WHERE organization_id=o_ok; IF n <> 1 THEN RAISE EXCEPTION 'wallet duplicated'; END IF;
  SELECT count(*) INTO n FROM ledger_entries WHERE wallet_id IN (SELECT id FROM wallets WHERE organization_id=o_ok); IF n <> 0 THEN RAISE EXCEPTION 'ledger touched'; END IF;
END $$;
ROLLBACK;
\echo customer-review: OK
