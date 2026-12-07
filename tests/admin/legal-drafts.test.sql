\set ON_ERROR_STOP on
\set QUIET on
BEGIN;
INSERT INTO users(email,role,status,mfa_required,email_verified_at) VALUES
 ('adm@x.co','admin_staff','active',true,now()),('sup@x.co','support_staff','active',true,now()),('root@x.co','super_admin','active',true,now()),('c@x.co','customer','active',false,now());
DO $$
DECLARE adm uuid; sup uuid; root uuid; cust uuid; d1 uuid; d2 uuid; n int; ok boolean; body text := 'Draft terms text for review purposes only.';
BEGIN
  SELECT id INTO adm FROM users WHERE email='adm@x.co'; SELECT id INTO sup FROM users WHERE email='sup@x.co';
  SELECT id INTO root FROM users WHERE email='root@x.co'; SELECT id INTO cust FROM users WHERE email='c@x.co';
  BEGIN PERFORM legal_create_draft(sup,'terms','en',body,NULL); RAISE EXCEPTION 'support created'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_permitted' THEN RAISE; END IF; END;
  BEGIN PERFORM legal_create_draft(cust,'terms','en',body,NULL); RAISE EXCEPTION 'customer created'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_permitted' THEN RAISE; END IF; END;
  d1 := legal_create_draft(adm,'terms','en',body,'203.0.113.9');
  SELECT version INTO n FROM legal_documents WHERE id=d1; IF n<>1 THEN RAISE EXCEPTION 'v1 expected'; END IF;
  PERFORM legal_update_draft(adm,d1,body || ' Edited.',NULL);
  -- cannot publish or review without super admin / review
  BEGIN PERFORM legal_publish(adm,d1,NULL); RAISE EXCEPTION 'admin published'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_permitted' THEN RAISE; END IF; END;
  BEGIN PERFORM legal_record_review(adm,d1,'counsel reviewed it fine',NULL); RAISE EXCEPTION 'admin reviewed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_permitted' THEN RAISE; END IF; END;
  BEGIN PERFORM legal_publish(root,d1,NULL); RAISE EXCEPTION 'published unreviewed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'review_required' THEN RAISE; END IF; END;
  BEGIN PERFORM legal_record_review(root,d1,'short',NULL); RAISE EXCEPTION 'no note'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'review_note_required' THEN RAISE; END IF; END;
  ok := legal_record_review(root,d1,'Reviewed by outside counsel, ref LR-1',NULL); IF NOT ok THEN RAISE EXCEPTION 'review'; END IF;
  ok := legal_record_review(root,d1,'Reviewed by outside counsel, ref LR-1',NULL); IF ok THEN RAISE EXCEPTION 'review not idempotent'; END IF;
  -- approved text is frozen
  BEGIN PERFORM legal_update_draft(adm,d1,body || ' Sneaky edit.',NULL); RAISE EXCEPTION 'edited approved'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_editable' THEN RAISE; END IF; END;
  ok := legal_publish(root,d1,NULL); IF NOT ok THEN RAISE EXCEPTION 'publish'; END IF;
  ok := legal_publish(root,d1,NULL); IF ok THEN RAISE EXCEPTION 'publish not idempotent'; END IF;
  d2 := legal_create_draft(adm,'terms','en',body || ' v2',NULL);
  SELECT version INTO n FROM legal_documents WHERE id=d2; IF n<>2 THEN RAISE EXCEPTION 'v2 expected'; END IF;
  SELECT count(*) INTO n FROM legal_documents WHERE published_at IS NOT NULL; IF n<>1 THEN RAISE EXCEPTION 'unexpected published %', n; END IF;
  SELECT count(*) INTO n FROM audit_events WHERE subject_type='legal_document'; IF n<>5 THEN RAISE EXCEPTION 'audit rows %', n; END IF;
END $$;
ROLLBACK;
\echo legal-drafts: OK
