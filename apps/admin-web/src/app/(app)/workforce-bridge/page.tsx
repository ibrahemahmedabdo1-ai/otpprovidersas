"use client";
import { useCallback,useEffect,useState } from "react";
import { Alert,Empty,Loading } from "../../../components/ui";
import { api,errorText,fmtDate } from "../../../lib/api";
import { useApp } from "../../../components/Providers";

type Req={id:string;scope:string;otp_owner_status:string;workforce_owner_status:string;workforce_decision_ref:string|null;status:string;expires_at:string;created_at:string;revoked_at:string|null};
export default function WorkforceBridgePage(){
 const {t}=useApp(); const [rows,setRows]=useState<Req[]|null>(null);const [err,setErr]=useState("");const [busy,setBusy]=useState("");
 const load=useCallback(async()=>{const r=await api<{requests:Req[]}>("GET","/v1/admin/workforce-bridge/requests");if(r.ok&&r.data&&Array.isArray(r.data.requests)){setRows(r.data.requests);setErr("");}else{setRows([]);setErr(errorText(r));}},[]);
 useEffect(()=>{void load();},[load]);
 async function act(path:string,body?:unknown){setBusy(path);setErr("");const r=await api("POST",path,body);setBusy("");if(!r.ok)setErr(errorText(r));await load();}
 const chip=(s:string)=>`chip ${s==="approved"?"ok":s==="pending"?"warn":"bad"}`;
 const label=(s:string)=>t(("wb."+s) as "wb.pending");
 return <><div className="pagehead"><h1>{t("wb.title")}</h1><p>{t("wb.sub")}</p></div>
 {err&&<Alert>{err}</Alert>}
 <div className="row" style={{marginBottom:"1rem"}}><button className="btn" disabled={!!busy} onClick={()=>void act("/v1/admin/workforce-bridge/requests")}>{t("wb.new")}</button></div>
 {rows===null?<Loading/>:rows.length===0?<Empty title={t("wb.empty")}/>:<div className="grid">{rows.map(x=>{const open=x.status==="pending";return <section className="card" key={x.id}>
 <div className="row" style={{justifyContent:"space-between",gap:"1rem"}}><strong>{t("wb.scope")}: {t("wb.scopeValue")}</strong><span className={chip(x.status)}>{label(x.status)}</span></div>
 <p className="muted">{t("wb.workforceOwner")}: <span className={chip(x.workforce_owner_status)}>{label(x.workforce_owner_status)}</span> · هوية مالك AI Workforce: <code>{x.workforce_decision_ref||"لم يقرر بعد"}</code> · {t("wb.otpOwner")}: <span className={chip(x.otp_owner_status)}>{label(x.otp_owner_status)}</span></p>
 <p className="muted">{t("wb.created")}: {fmtDate(x.created_at)} · {t("wb.expires")}: {fmtDate(x.expires_at)} · {t("wb.credential")}</p>
 {open&&x.workforce_owner_status!=="approved"&&<p>{t("wb.waitWorkforce")}</p>}
 <div className="row">{open&&x.workforce_owner_status==="approved"&&<button className="btn" disabled={!!busy} onClick={()=>void act(`/v1/admin/workforce-bridge/requests/${x.id}/decision`,{decision:"approve"})}>{t("wb.approve")}</button>}
 {open&&<button className="btn ghost" disabled={!!busy} onClick={()=>void act(`/v1/admin/workforce-bridge/requests/${x.id}/decision`,{decision:"reject"})}>{t("wb.reject")}</button>}
 {(x.status==="pending"||x.status==="approved")&&<button className="btn ghost" disabled={!!busy} onClick={()=>{if(window.confirm(t("wb.revokeConfirm")))void act(`/v1/admin/workforce-bridge/requests/${x.id}/revoke`);}}>{t("wb.revoke")}</button>}</div>
 </section>;})}</div>}</>;
}
