"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useApp } from "../../../components/Providers";
import { Alert, Empty, Loading } from "../../../components/ui";
import { api, errorText, fmtDate } from "../../../lib/api";

type Customer = { id:string; name:string; email:string };
type Line = { description:string; quantity:string; unitPrice:string };
type Invoice = { id:string; invoiceNumber:string; currency:string; status:string; issueDate:string; dueDate:string; subtotalMinor:string; discountMinor:string; taxMinor:string; totalMinor:string; paidMinor:string; organization:string; email:string; createdAt:string };
const today=()=>new Date().toISOString().slice(0,10);
const amount=(minor:string,currency:string)=>new Intl.NumberFormat("en",{style:"currency",currency}).format(Number(minor)/100);
const STATUS:Record<string,string>={draft:"Draft",sent:"Sent",partially_paid:"Partially paid",paid:"Paid",overdue:"Overdue",cancelled:"Cancelled"};

export default function InvoicesPage(){
  const {user,t}=useApp();
  const [customers,setCustomers]=useState<Customer[]>([]);
  const [rows,setRows]=useState<Invoice[]|null>(null);
  const [customerId,setCustomerId]=useState("");
  const [currency,setCurrency]=useState("USD");
  const [issueDate,setIssueDate]=useState(today());
  const [dueDate,setDueDate]=useState(()=>{const d=new Date();d.setDate(d.getDate()+14);return d.toISOString().slice(0,10)});
  const [items,setItems]=useState<Line[]>([{description:"",quantity:"1",unitPrice:""}]);
  const [discount,setDiscount]=useState("0");
  const [taxRate,setTaxRate]=useState("0");
  const [notes,setNotes]=useState("");
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState("");
  const [notice,setNotice]=useState("");
  const isSuper=user?.role==="super_admin";

  const load=useCallback(async()=>{
    const [c,i]=await Promise.all([api<Customer[]>("GET","/v1/admin/invoices/customers"),api<Invoice[]>("GET","/v1/admin/invoices")]);
    if(c.ok&&c.data){setCustomers(c.data);if(!customerId&&c.data[0])setCustomerId(c.data[0].id);}else setErr(errorText(c));
    if(i.ok&&i.data)setRows(i.data);else{setRows([]);setErr(errorText(i));}
  },[customerId]);
  useEffect(()=>{void load()},[load]);

  function patchLine(index:number,patch:Partial<Line>){setItems(v=>v.map((x,i)=>i===index?{...x,...patch}:x));}
  async function create(e:FormEvent){
    e.preventDefault();setBusy(true);setErr("");setNotice("");
    const r=await api<{invoiceNumber:string}>("POST","/v1/admin/invoices",{organizationId:customerId,currency,issueDate,dueDate,items:items.map(x=>({description:x.description,quantity:Number(x.quantity),unitPrice:x.unitPrice})),discount,taxRate,notes});
    setBusy(false);if(!r.ok){setErr(errorText(r));return;}
    setNotice("Draft "+r.data?.invoiceNumber+" created. It has not been emailed and no wallet balance was changed.");
    setItems([{description:"",quantity:"1",unitPrice:""}]);setDiscount("0");setTaxRate("0");setNotes("");await load();
  }
  async function send(id:string,number:string){
    if(!window.confirm("Send invoice "+number+" to the customer's registered email address?"))return;
    setBusy(true);setErr("");setNotice("");
    const r=await api("POST",`/v1/admin/invoices/${id}/send`);
    setBusy(false);if(!r.ok){setErr(errorText(r));return;}setNotice("Invoice "+number+" emailed successfully.");await load();
  }
  async function payment(inv:Invoice){
    if(!isSuper)return;
    const remaining=(Number(inv.totalMinor)-Number(inv.paidMinor))/100;
    const entered=window.prompt("Verified amount received ("+inv.currency+"). Remaining: "+remaining.toFixed(2));
    if(entered===null)return;
    const method=window.prompt("Payment method: bank_transfer, cash, card, other","bank_transfer");
    if(method===null)return;
    const note=window.prompt("Verification note (5–500 characters). Confirm only after checking the receiving account.");
    if(note===null)return;
    const reference=window.prompt("Bank/payment reference (optional)","")??"";
    setBusy(true);setErr("");setNotice("");
    const r=await api("POST",`/v1/admin/invoices/${inv.id}/payments`,{amount:entered,method,note,reference});
    setBusy(false);if(!r.ok){setErr(errorText(r));return;}setNotice("Verified payment recorded for "+inv.invoiceNumber+". Wallet credit was not changed.");await load();
  }
  async function cancel(inv:Invoice){
    const reason=window.prompt("Cancellation reason (5–500 characters):");if(reason===null)return;
    setBusy(true);setErr("");setNotice("");
    const r=await api("POST",`/v1/admin/invoices/${inv.id}/cancel`,{reason});
    setBusy(false);if(!r.ok){setErr(errorText(r));return;}setNotice(inv.invoiceNumber+" cancelled. Historical record retained.");await load();
  }

  return <>
    <div className="pagehead"><h1>{t("inv.title")}</h1><p>Create and email customer invoices, track outstanding amounts, and record payments only after independently verifying that funds arrived. Invoices never add wallet credit automatically.</p></div>
    {err&&<Alert>{err}</Alert>}{notice&&<Alert kind="ok">{notice}</Alert>}
    <section className="card">
      <h2>{t("inv.create")}</h2>
      {customers.length===0?<p className="muted">{t("inv.noCustomers")}</p>:<form onSubmit={e=>void create(e)}>
        <div className="row" style={{gap:"1rem",flexWrap:"wrap"}}>
          <label className="field"><span>{t("inv.customer")}</span><select value={customerId} onChange={e=>setCustomerId(e.target.value)} required>{customers.map(c=><option key={c.id} value={c.id}>{c.name} — {c.email}</option>)}</select></label>
          <label className="field"><span>{t("inv.currency")}</span><select value={currency} onChange={e=>setCurrency(e.target.value)}>{["USD","EUR","EGP","AED","GBP"].map(x=><option key={x}>{x}</option>)}</select></label>
          <label className="field"><span>{t("inv.issueDate")}</span><input type="date" value={issueDate} onChange={e=>setIssueDate(e.target.value)} required/></label>
          <label className="field"><span>{t("inv.dueDate")}</span><input type="date" min={issueDate} value={dueDate} onChange={e=>setDueDate(e.target.value)} required/></label>
        </div>
        <h3>{t("inv.lines")}</h3>
        {items.map((x,i)=><div className="row" key={i} style={{gap:".5rem",marginBottom:".5rem",flexWrap:"wrap"}}>
          <label className="field" style={{flex:"3 1 220px"}}><span>{t("inv.description")}</span><input value={x.description} maxLength={160} onChange={e=>patchLine(i,{description:e.target.value})} required/></label>
          <label className="field" style={{flex:"1 1 90px"}}><span>{t("inv.quantity")}</span><input type="number" min="1" max="10000" step="1" value={x.quantity} onChange={e=>patchLine(i,{quantity:e.target.value})} required/></label>
          <label className="field" style={{flex:"1 1 130px"}}><span>{t("inv.unitPrice")} ({currency})</span><input inputMode="decimal" value={x.unitPrice} onChange={e=>patchLine(i,{unitPrice:e.target.value})} placeholder="0.00" required/></label>
          {items.length>1&&<button type="button" className="btn ghost small" onClick={()=>setItems(v=>v.filter((_,j)=>j!==i))}>{t("inv.remove")}</button>}
        </div>)}
        <button type="button" className="btn ghost small" onClick={()=>setItems(v=>[...v,{description:"",quantity:"1",unitPrice:""}])} disabled={items.length>=50}>{t("inv.addLine")}</button>
        <div className="row" style={{gap:"1rem",flexWrap:"wrap",marginTop:"1rem"}}>
          <label className="field"><span>{t("inv.discount")} ({currency})</span><input inputMode="decimal" value={discount} onChange={e=>setDiscount(e.target.value)}/></label>
          <label className="field"><span>{t("inv.tax")}</span><input type="number" min="0" max="100" step="1" value={taxRate} onChange={e=>setTaxRate(e.target.value)}/></label>
        </div>
        <label className="field"><span>{t("inv.notes")}</span><textarea rows={2} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
        <button className="btn" type="submit" disabled={busy||!customerId}>{busy?t("inv.saving"):t("inv.createDraft")}</button>
      </form>}
    </section>
    <section className="card">
      <h2>{t("inv.register")}</h2>
      {rows===null?<Loading/>:rows.length===0?<Empty title={t("inv.noInvoices")} body={t("inv.first")}/>:
      <div className="tablewrap"><table><thead><tr><th>{t("inv.invoice")}</th><th>{t("inv.customer")}</th><th>{t("inv.issuedDue")}</th><th>{t("inv.total")}</th><th>{t("inv.paid")}</th><th>{t("inv.balance")}</th><th>Status</th><th>{t("inv.actions")}</th></tr></thead>
      <tbody>{rows.map(inv=><tr key={inv.id}>
        <td>{inv.invoiceNumber}<div className="muted">{inv.email}</div></td><td>{inv.organization}</td><td>{String(inv.issueDate).slice(0,10)} / {String(inv.dueDate).slice(0,10)}</td>
        <td>{amount(inv.totalMinor,inv.currency)}</td><td>{amount(inv.paidMinor,inv.currency)}</td><td>{amount(String(Number(inv.totalMinor)-Number(inv.paidMinor)),inv.currency)}</td>
        <td><span className={`chip ${inv.status==="paid"?"ok":inv.status==="cancelled"?"bad":inv.status==="overdue"?"bad":"warn"}`}>{STATUS[inv.status]??inv.status}</span></td>
        <td><div className="row" style={{gap:".35rem",flexWrap:"wrap"}}>
          {inv.status!=="paid"&&inv.status!=="cancelled"&&<button className="btn small" disabled={busy} onClick={()=>void send(inv.id,inv.invoiceNumber)}>{t("inv.email")}</button>}
          {isSuper&&inv.status!=="paid"&&inv.status!=="cancelled"&&<button className="btn small" disabled={busy} onClick={()=>void payment(inv)}>{t("inv.recordPayment")}</button>}
          {isSuper&&inv.paidMinor==="0"&&inv.status!=="cancelled"&&<button className="btn danger small" disabled={busy} onClick={()=>void cancel(inv)}>{t("inv.cancel")}</button>}
        </div></td>
      </tr>)}</tbody></table></div>}
    </section>
    {!isSuper&&<p className="hint">{t("inv.onlySuper")}</p>}
  </>;
}
