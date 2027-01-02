/** Audience selection. Filters are validated and turned into parameterised SQL; no filter can widen consent. */
export type Filters = {
  accountStatus?: "active" | "pending"; usedEmail?: boolean; usedWhatsapp?: boolean; usingApi?: boolean; hasDeposit?: boolean; lowBalance?: boolean;
  inactiveDays?: number; registeredWithinDays?: number; registeredFrom?: string; registeredTo?: string; countries?: string[]; locales?: string[];
};

export function cleanFilters(raw: unknown): Filters {
  const r = (raw ?? {}) as Record<string, unknown>;
  const f: Filters = {};
  if (r.accountStatus === "active" || r.accountStatus === "pending") f.accountStatus = r.accountStatus;
  for (const k of ["usedEmail", "usedWhatsapp", "usingApi", "hasDeposit", "lowBalance"] as const) if (r[k] === true) f[k] = true;
  for (const k of ["inactiveDays", "registeredWithinDays"] as const) { const n = Number(r[k]); if (Number.isInteger(n) && n > 0 && n <= 3650) f[k] = n; }
  for (const k of ["registeredFrom", "registeredTo"] as const) if (typeof r[k] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r[k] as string) && !Number.isNaN(Date.parse(r[k] as string))) f[k] = r[k] as string;
  if (Array.isArray(r.countries)) f.countries = r.countries.filter((x): x is string => typeof x === "string" && /^[A-Z]{2}$/.test(x)).slice(0, 50);
  if (Array.isArray(r.locales)) f.locales = r.locales.filter((x): x is string => ["en", "ar", "ru", "es", "de", "zh"].includes(x as string));
  return f;
}

/** FROM/WHERE for customers matching the filters (consent and suppression are applied separately). */
export function audienceSql(f: Filters, lowBalanceMicro: number, params: unknown[] = []): { sql: string; params: unknown[] } {
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const where = ["u.role='customer'", "u.status='active'"];
  const used = (channel: string) => `EXISTS (SELECT 1 FROM otp_requests r JOIN projects pr ON pr.id=r.project_id WHERE pr.organization_id=o.id AND r.mode='live' AND r.channel='${channel}')`;
  const verified = "EXISTS (SELECT 1 FROM customer_verifications v WHERE v.organization_id=o.id AND v.status='approved')";
  if (f.accountStatus === "active") where.push(verified);
  if (f.accountStatus === "pending") where.push(`NOT ${verified}`);
  if (f.usedEmail) where.push(used("email"));
  if (f.usedWhatsapp) where.push(used("whatsapp"));
  if (f.usingApi) where.push("EXISTS (SELECT 1 FROM api_keys k JOIN projects pr ON pr.id=k.project_id WHERE pr.organization_id=o.id AND k.revoked_at IS NULL AND k.last_used_at IS NOT NULL)");
  if (f.hasDeposit) where.push("EXISTS (SELECT 1 FROM ledger_entries l JOIN wallets w ON w.id=l.wallet_id WHERE w.organization_id=o.id AND l.entry_type='deposit')");
  if (f.lowBalance) where.push(`EXISTS (SELECT 1 FROM wallets w WHERE w.organization_id=o.id AND w.paid_micro_usd+w.promo_micro_usd-w.reserved_micro_usd < ${p(lowBalanceMicro)}::bigint)`);
  if (f.inactiveDays) where.push(`NOT EXISTS (SELECT 1 FROM otp_requests r JOIN projects pr ON pr.id=r.project_id WHERE pr.organization_id=o.id AND r.created_at > now()-make_interval(days=>${p(f.inactiveDays)}::int))`);
  if (f.registeredWithinDays) where.push(`u.created_at > now()-make_interval(days=>${p(f.registeredWithinDays)}::int)`);
  if (f.registeredFrom) where.push(`u.created_at >= ${p(f.registeredFrom)}::date`);
  if (f.registeredTo) where.push(`u.created_at < ${p(f.registeredTo)}::date + 1`);
  if (f.countries?.length) where.push(`o.country = ANY(${p(f.countries)}::text[])`);
  if (f.locales?.length) where.push(`u.locale = ANY(${p(f.locales)}::text[])`);
  const sql = `FROM users u
    LEFT JOIN LATERAL (SELECT id,name,country FROM organizations WHERE owner_user_id=u.id ORDER BY created_at LIMIT 1) o ON true
    LEFT JOIN comm_preferences cp ON cp.user_id=u.id
    LEFT JOIN comm_suppressions s ON s.email=u.email
    WHERE ${where.join(" AND ")}`;
  return { sql, params };
}
