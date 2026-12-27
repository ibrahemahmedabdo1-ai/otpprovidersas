// End-to-end check of staff login and admin deposit approval against a RUNNING local API.
//   node scripts/smoke-admin.mjs [http://localhost:3001]
// Needs: a verified customer (SMOKE_EMAIL / SMOKE_PASSWORD, e.g. from smoke-auth.mjs) and a THROWAWAY super admin
// (ADMIN_EMAIL / ADMIN_PASSWORD) created with: ROLE=super_admin ALLOW_SECOND_SUPER_ADMIN=1 pnpm create-staff
// It approves a test deposit, so never point it at production.

const base = process.argv[2] ?? "http://localhost:3001";
const need = (k) => { const v = process.env[k]; if (!v) { console.error(`Set ${k}`); process.exit(1); } return v; };
const cust = { email: need("SMOKE_EMAIL"), password: need("SMOKE_PASSWORD") };
const adm = { email: need("ADMIN_EMAIL"), password: need("ADMIN_PASSWORD") };

let failed = 0;
const check = (n, c, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  " + x}`); if (!c) failed++; };
const call = async (m, p, { body, tok } = {}) => {
  const r = await fetch(base + p, { method: m, headers: { "content-type": "application/json", "x-client-type": "mobile", ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* 204 */ }
  return { status: r.status, json };
};
const j = JSON.stringify;

// ---- customer: ask for a top-up
let r = await call("POST", "/v1/auth/login", { body: cust });
const ctok = r.json?.token;
check("customer logs in without MFA", r.status === 200 && ctok && !r.json.mfa, j(r));
r = await call("POST", "/v1/console/wallet/deposits", { tok: ctok, body: { amountUsd: "7.00", note: `smoke admin ${Date.now()}` } });
check("customer requests a deposit", r.status === 201, j(r));
const dep = r.json?.id;
const before = (await call("GET", "/v1/console/wallet", { tok: ctok })).json;

// ---- admin: password only
r = await call("POST", "/v1/auth/login", { body: adm });
check("staff logs in with password only", r.status === 200 && r.json?.token && !r.json.mfa, j(r));
const atok = r.json?.token;
r = await call("GET", "/v1/admin/deposits", { tok: atok });
check("staff session reaches admin routes (200)", r.status === 200, j(r));

// ---- admin actions
r = await call("GET", "/v1/admin/deposits?status=requested", { tok: atok });
check("admin sees the requested deposit", r.status === 200 && r.json?.some((d) => d.id === dep), j(r));
r = await call("POST", `/v1/admin/deposits/${dep}/approve`, { tok: atok, body: {} });
check("approving without a receipt note is refused (400)", r.status === 400, j(r));
r = await call("POST", `/v1/admin/deposits/${dep}/approve`, { tok: atok, body: { receiptNote: "smoke test: funds verified" } });
check("approve with receipt note credits (200, credited=true)", r.status === 200 && r.json?.credited === true, j(r));
r = await call("POST", `/v1/admin/deposits/${dep}/approve`, { tok: atok, body: { receiptNote: "smoke test: funds verified" } });
check("approving again credits nothing more (credited=false)", r.status === 200 && r.json?.credited === false, j(r));
const after = (await call("GET", "/v1/console/wallet", { tok: ctok })).json;
check("customer wallet paid balance rose by exactly 7.00 USD", (after?.paid?.microUsd ?? NaN) - (before?.paid?.microUsd ?? NaN) === 7_000_000, j({ before, after }));
r = await call("GET", "/v1/admin/deposits", { tok: ctok });
check("a customer cannot use admin routes (403)", r.status === 403, j(r));

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
console.log("Now delete the throwaway admin (ask Claude for the one-line cleanup).");
process.exit(failed ? 1 : 0);
