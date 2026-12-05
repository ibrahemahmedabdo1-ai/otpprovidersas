-- Structural regression checks for the invoice migration. No customer or wallet data is created or changed.
DO $$
BEGIN
  IF to_regclass('public.customer_invoices') IS NULL THEN RAISE EXCEPTION 'customer_invoices table missing'; END IF;
  IF to_regclass('public.customer_invoice_payments') IS NULL THEN RAISE EXCEPTION 'customer_invoice_payments table missing'; END IF;
  IF to_regclass('public.customer_invoice_number_seq') IS NULL THEN RAISE EXCEPTION 'customer invoice sequence missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customer_invoices' AND column_name='paid_minor') THEN
    RAISE EXCEPTION 'invoice paid_minor column missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.customer_invoices'::regclass AND contype='c') THEN
    RAISE EXCEPTION 'invoice integrity constraints missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.customer_invoice_payments'::regclass AND contype='f') THEN
    RAISE EXCEPTION 'invoice payment foreign key missing';
  END IF;
END;
$$;
