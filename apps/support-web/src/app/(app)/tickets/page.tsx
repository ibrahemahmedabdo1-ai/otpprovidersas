"use client";
import Link from "next/link";
import {useCallback,useEffect,useState} from "react";
import {Alert,Empty,Loading} from "../../../components/ui";
import {api,errorText,fmtDate} from "../../../lib/api";
type Ticket={id:string;subject:string;status:string;priority:string;requester:string;organization:string;assignee:string|null;updatedAt:string};
type Email={id:string;from:string;subject:string;preview:string;ticketId:string|null;status:string;receivedAt:string};
export default function SupportTickets(){
 const [tickets,setTickets]=useState<Ticket[]|null>(null);const [emails,setEmails]=useState<Email[]|null>(null);const [err,setErr]=useState("");
 const load=useCallback(async()=>{const [a,b]=await Promise.all([api<Ticket[]>("GET","/v1/support/tickets"),api<Email[]>("GET","/v1/support/tickets/email-inbox")]);setTickets(a.ok&&a.data?a.data:[]);setEmails(b.ok&&b.data?b.data:[]);setErr(!a.ok?errorText(a):!b.ok?errorText(b):"");},[]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),15000);return()=>window.clearInterval(timer);},[load]);
 return <><div className="pagehead"><h1>Support inbox</h1><p>Customer tickets and incoming email for support@otpprovider.com. Only verified customer senders are automatically matched to accounts.</p><button className="btn ghost small" onClick={()=>void load()}>Refresh</button></div>
 {err&&<Alert>{err}</Alert>}
 <section className="card"><h2>Inbound email</h2>{emails===null?<Loading/>:emails.length===0?<Empty title="No inbound emails yet"/>:<div className="tablewrap"><table><thead><tr><th>From</th><th>Subject / preview</th><th>Received</th><th>Status</th><th>Ticket</th></tr></thead><tbody>{emails.map(e=><tr key={e.id}><td>{e.from}</td><td><strong>{e.subject}</strong><div className="muted">{e.preview}</div></td><td>{fmtDate(e.receivedAt)}</td><td>{e.status==="matched"?"Matched":e.status==="ignored"?"Ignored":"Needs customer matching"}</td><td>{e.ticketId?<Link href={`/tickets/${e.ticketId}`}>Open ticket</Link>:"Unmatched sender"}</td></tr>)}</tbody></table></div>}</section>
 <section className="card"><h2>Customer tickets</h2>{tickets===null?<Loading/>:tickets.length===0?<Empty title="No tickets yet"/>:<div className="tablewrap"><table><thead><tr><th>Subject</th><th>Customer</th><th>Organization</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Updated</th></tr></thead><tbody>{tickets.map(t=><tr key={t.id}><td><Link href={`/tickets/${t.id}`}>{t.subject}</Link></td><td>{t.requester}</td><td>{t.organization}</td><td>{t.status}</td><td>{t.priority}</td><td>{t.assignee??"Unassigned"}</td><td>{fmtDate(t.updatedAt)}</td></tr>)}</tbody></table></div>}</section>
 </>;
}
