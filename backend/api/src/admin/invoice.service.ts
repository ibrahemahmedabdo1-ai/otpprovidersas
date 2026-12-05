import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid } from "../auth/validators";
import { writeAudit } from "../common/audit";
import { cleanIp } from "../common/ip";
import { buildInvoicePdf } from "./invoice-pdf";

type Item = { description: string; quantity: number; unitPriceMinor: number };
const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
const fail = (field: string, message: string): never => { throw new BadRequestException({ error: "validation_failed", fields: { [field]: message } }); };
const html = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c] ?? c));
const moneyMinor = (v: unknown, field: string): number => {
  const s = typeof v === "number" ? String(v) : v;
  if (typeof s !== "string" || !/^\d{1,8}(\.\d{1,2})?$/.test(s.trim())) return fail(field, "Enter a positive amount with up to 2 decimal places");
  const [a, b = ""] = s.trim().split(".");
  const n = Number(a) * 100 + Number(b.padEnd(2, "0"));
  if (!Number.isSafeInteger(n) || n < 0 || n > 9_000_000_000) return fail(field, "Amount is out of range");
  return n;
};
const fmt = (n: number | string, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).format(Number(n) / 100);

@Injectable()
export class InvoiceService {
  constructor(private readonly db: DbService) {}
  private staff(c: AuthContext) { if (!["super_admin","admin_staff"].includes(c.role)) throw new ForbiddenException({ error: "forbidden" }); }
  private super(c: AuthContext) { if (c.role !== "super_admin") throw new ForbiddenException({ error: "forbidden" }); }
  private id(v: string) { if (!isUuid(v)) throw new NotFoundException({ error: "not_found" }); return v; }

  async customers(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT o.id, o.name, u.email FROM organizations o JOIN users u ON u.id=o.owner_user_id
      WHERE u.role='customer' AND u.status='active' ORDER BY o.name LIMIT 500`);
    return r.rows.map(x => ({ id: x.id as string, name: x.name as string, email: x.email as string }));
  }

  async list(c: AuthContext) {
    this.staff(c);
    const r = await this.db.pool.query(`SELECT i.id, i.invoice_number, i.currency, i.status, i.issue_date, i.due_date,
      i.subtotal_minor::text, i.discount_minor::text, i.tax_minor::text, i.total_minor::text, i.paid_minor::text,
      i.created_at, o.name AS organization, u.email
      FROM customer_invoices i JOIN organizations o ON o.id=i.organization_id JOIN users u ON u.id=o.owner_user_id
      ORDER BY i.created_at DESC LIMIT 200`);
    return r.rows.map(x => ({ id:x.id, invoiceNumber:x.invoice_number, currency:x.currency, status:x.status === "sent" && String(x.due_date) < new Date().toISOString().slice(0,10) ? "overdue" : x.status,
      issueDate:x.issue_date, dueDate:x.due_date, subtotalMinor:String(x.subtotal_minor), discountMinor:String(x.discount_minor), taxMinor:String(x.tax_minor),
      totalMinor:String(x.total_minor), paidMinor:String(x.paid_minor), organization:x.organization, email:x.email, createdAt:x.created_at }));
  }

  async create(c: AuthContext, body: unknown, ip?: string) {
    this.staff(c);
    const b = obj(body), organizationId = typeof b.organizationId === "string" ? this.id(b.organizationId) : fail("organizationId","Choose a customer");
    const currency = b.currency;
    if (!["USD","EUR","EGP","AED","GBP"].includes(String(currency))) fail("currency","Choose a supported currency");
    const issueDate = typeof b.issueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.issueDate) ? b.issueDate : new Date().toISOString().slice(0,10);
    const dueDate = typeof b.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.dueDate) ? b.dueDate : fail("dueDate","Enter a valid due date");
    if (dueDate < issueDate) fail("dueDate","Due date must be on or after issue date");
    if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 50) fail("items","Add between 1 and 50 line items");
    const rawItems = b.items as unknown[];
    const items: Item[] = rawItems.map((raw: unknown, i: number) => {
      const x=obj(raw), description=typeof x.description==="string" ? x.description.trim().slice(0,160) : "";
      if (description.length<2) fail("items",`Line ${i+1}: description is required`);
      const quantity = x.quantity;
      if (typeof quantity!=="number" || !Number.isInteger(quantity) || quantity<1 || quantity>10000) fail("items",`Line ${i+1}: quantity must be 1–10000`);
      const unitPriceMinor=moneyMinor(x.unitPrice, `item${i+1}`);
      return { description, quantity: quantity as number, unitPriceMinor };
    });
    const subtotal = items.reduce((s,x)=>s+x.quantity*x.unitPriceMinor,0);
    if (!Number.isSafeInteger(subtotal) || subtotal<=0 || subtotal>9_000_000_000) fail("items","Invoice total is out of range");
    const discount = b.discount === undefined || b.discount === "" ? 0 : moneyMinor(b.discount,"discount");
    if (discount>subtotal) fail("discount","Discount cannot exceed subtotal");
    const taxRate = b.taxRate === undefined || b.taxRate === "" ? 0 : Number(b.taxRate);
    if (!Number.isInteger(taxRate) || taxRate<0 || taxRate>100) fail("taxRate","Tax must be between 0 and 100 percent");
    const tax = Math.round((subtotal-discount)*taxRate/100);
    const total = subtotal-discount+tax;
    if (total<=0 || total>9_000_000_000) fail("items","Invoice total must be greater than zero");
    const notes = typeof b.notes==="string" ? b.notes.trim().slice(0,1000) : "";
    return this.db.tx(async q => {
      const org=await q.query("SELECT id FROM organizations WHERE id=$1::uuid",[organizationId]);
      if (!org.rowCount) throw new NotFoundException({error:"customer_not_found"});
      await q.query("SELECT pg_advisory_xact_lock(8102026)");
      const seq=await q.query("SELECT nextval('customer_invoice_number_seq')::text AS n");
      const number=`OTP-${issueDate.slice(0,4)}-${String(seq.rows[0].n).padStart(6,"0")}`;
      const r=await q.query(`INSERT INTO customer_invoices(invoice_number,organization_id,created_by,currency,issue_date,due_date,items,subtotal_minor,discount_minor,tax_rate_bps,tax_minor,total_minor,notes)
        VALUES($1,$2,$3,$4,$5::date,$6::date,$7::jsonb,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [number,organizationId,c.userId,currency,issueDate,dueDate,JSON.stringify(items),subtotal,discount,taxRate*100,tax,total,notes]);
      const id=r.rows[0].id as string;
      await writeAudit(q,{actorId:c.userId,action:"invoice.created",subjectType:"invoice",subjectId:id,ip:cleanIp(ip),meta:{invoiceNumber:number,currency,totalMinor:total}});
      return {id,invoiceNumber:number,status:"draft",totalMinor:String(total)};
    });
  }

  async send(c: AuthContext, idRaw: string, ip?: string) {
    this.staff(c); const id=this.id(idRaw);
    const r=await this.db.pool.query(`SELECT i.*,o.name AS organization,u.email FROM customer_invoices i
      JOIN organizations o ON o.id=i.organization_id JOIN users u ON u.id=o.owner_user_id WHERE i.id=$1::uuid`,[id]);
    const i=r.rows[0]; if(!i) throw new NotFoundException({error:"not_found"});
    if(i.status==="paid"||i.status==="cancelled") throw new ConflictException({error:"invoice_not_sendable"});
    const apiKey=process.env.RESEND_API_KEY, from=process.env.EMAIL_FROM;
    if(!apiKey||!from) throw new ConflictException({error:"invoice_email_not_configured"});
    const items=Array.isArray(i.items)?i.items as Item[]:[];
    const rows=items.map(x=>`<tr><td>${html(x.description)}</td><td>${x.quantity}</td><td>${fmt(x.unitPriceMinor,i.currency)}</td><td>${fmt(x.quantity*x.unitPriceMinor,i.currency)}</td></tr>`).join("");
    const subject=`OTPProvider invoice ${i.invoice_number}`;
    const text=[`Invoice ${i.invoice_number}`,`Customer: ${i.organization}`,`Issue date: ${String(i.issue_date).slice(0,10)}`,`Due date: ${String(i.due_date).slice(0,10)}`,...items.map(x=>`${x.description} × ${x.quantity}: ${fmt(x.quantity*x.unitPriceMinor,i.currency)}`),`Subtotal: ${fmt(i.subtotal_minor,i.currency)}`,`Discount: ${fmt(i.discount_minor,i.currency)}`,`Tax: ${fmt(i.tax_minor,i.currency)}`,`Total due: ${fmt(i.total_minor,i.currency)}`,i.notes? `Notes: ${i.notes}`:""].filter(Boolean).join("\n");
    const htmlBody=`<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#172033"><h1>OTPProvider</h1><h2>Invoice ${html(i.invoice_number)}</h2><p>Bill to: ${html(i.organization)} · ${html(i.email)}</p><p>Issued: ${String(i.issue_date).slice(0,10)} · Due: ${String(i.due_date).slice(0,10)}</p><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Description</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table><p>Subtotal: ${fmt(i.subtotal_minor,i.currency)}<br>Discount: ${fmt(i.discount_minor,i.currency)}<br>Tax: ${fmt(i.tax_minor,i.currency)}</p><h2>Amount due: ${fmt(i.total_minor,i.currency)}</h2><p>${html(i.notes??"")}</p><p>Please reply to this email if you have questions about this invoice.</p></div>`;
        const pdfLines = [
      "OTPProvider - TAX INVOICE",
      `Invoice: ${i.invoice_number}`,
      `Customer: ${i.organization} (${i.email})`,
      `Issue date: ${String(i.issue_date).slice(0,10)}`,
      `Due date: ${String(i.due_date).slice(0,10)}`,
      "",
      "DESCRIPTION | QTY | UNIT PRICE | LINE TOTAL",
      ...items.map(x => `${x.description} | ${x.quantity} | ${fmt(x.unitPriceMinor,i.currency)} | ${fmt(x.quantity*x.unitPriceMinor,i.currency)}`),
      "",
      `Subtotal: ${fmt(i.subtotal_minor,i.currency)}`,
      `Discount: ${fmt(i.discount_minor,i.currency)}`,
      `Tax: ${fmt(i.tax_minor,i.currency)}`,
      `TOTAL DUE: ${fmt(i.total_minor,i.currency)}`,
      i.notes ? `Notes: ${i.notes}` : "",
      "Invoice issuance does not add wallet credit. Payments are confirmed separately after receipt verification."
    ].filter(Boolean);
    const pdf = buildInvoicePdf(pdfLines);
    const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{authorization:`Bearer ${apiKey}`,"content-type":"application/json","Idempotency-Key":`invoice-${id}`},body:JSON.stringify({from,to:[i.email],subject,text,html:htmlBody,attachments:[{filename:`${i.invoice_number}.pdf`,content:pdf.toString("base64")}]}),signal:AbortSignal.timeout(12000)}) as unknown as {ok:boolean;status:number};
    if(!response.ok) throw new ConflictException({error:"invoice_email_send_failed",providerStatus:response.status});
    await this.db.tx(async q=>{
      await q.query("UPDATE customer_invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END,sent_at=now(),updated_at=now() WHERE id=$1::uuid",[id]);
      await writeAudit(q,{actorId:c.userId,action:"invoice.sent",subjectType:"invoice",subjectId:id,ip:cleanIp(ip),meta:{recipient:i.email}});
    });
    return {sent:true,invoiceNumber:i.invoice_number};
  }

  async payment(c: AuthContext,idRaw:string,body:unknown,ip?:string) {
    this.super(c); const id=this.id(idRaw), b=obj(body);
    const amount=moneyMinor(b.amount,"amount");
    if(amount<=0) fail("amount","Payment must be greater than zero");
    const method=b.method;
    if(!["bank_transfer","cash","card","other"].includes(String(method))) fail("method","Choose a payment method");
    const note=typeof b.note==="string"?b.note.trim():"";
    if(note.length<5||note.length>500) fail("note","A verification note of 5–500 characters is required");
    const reference=typeof b.reference==="string"?b.reference.trim().slice(0,120):"";
    return this.db.tx(async q=>{
      const r=await q.query("SELECT total_minor,paid_minor,status FROM customer_invoices WHERE id=$1::uuid FOR UPDATE",[id]);
      if(!r.rowCount) throw new NotFoundException({error:"not_found"});
      const inv=r.rows[0], due=BigInt(inv.total_minor)-BigInt(inv.paid_minor);
      if(inv.status==="cancelled"||due<=0n) throw new ConflictException({error:"invoice_not_payable"});
      if(BigInt(amount)>due) fail("amount","Payment cannot exceed the remaining balance");
      await q.query("INSERT INTO customer_invoice_payments(invoice_id,amount_minor,method,reference,note,confirmed_by) VALUES($1,$2,$3,$4,$5,$6)",[id,amount,method,reference||null,note,c.userId]);
      const paid=BigInt(inv.paid_minor)+BigInt(amount), total=BigInt(inv.total_minor), status=paid===total?"paid":"partially_paid";
      await q.query("UPDATE customer_invoices SET paid_minor=$2,status=$3,paid_at=CASE WHEN $3='paid' THEN now() ELSE paid_at END,updated_at=now() WHERE id=$1::uuid",[id,paid.toString(),status]);
      await writeAudit(q,{actorId:c.userId,action:"invoice.payment_confirmed",subjectType:"invoice",subjectId:id,ip:cleanIp(ip),meta:{amountMinor:String(amount),method,reference:reference||null,status}});
      return {status,paidMinor:String(paid),remainingMinor:String(total-paid)};
    });
  }

  async cancel(c:AuthContext,idRaw:string,body:unknown,ip?:string) {
    this.super(c); const id=this.id(idRaw), b=obj(body), reason=typeof b.reason==="string"?b.reason.trim():"";
    if(reason.length<5||reason.length>500) fail("reason","Cancellation reason of 5–500 characters is required");
    return this.db.tx(async q=>{
      const r=await q.query("SELECT status,paid_minor FROM customer_invoices WHERE id=$1::uuid FOR UPDATE",[id]);
      if(!r.rowCount) throw new NotFoundException({error:"not_found"});
      if(r.rows[0].status==="cancelled") return {cancelled:false};
      if(BigInt(r.rows[0].paid_minor)>0n) throw new ConflictException({error:"invoice_has_payments"});
      await q.query("UPDATE customer_invoices SET status='cancelled',cancelled_at=now(),updated_at=now() WHERE id=$1::uuid",[id]);
      await writeAudit(q,{actorId:c.userId,action:"invoice.cancelled",subjectType:"invoice",subjectId:id,ip:cleanIp(ip),meta:{reason}});
      return {cancelled:true};
    });
  }
}
