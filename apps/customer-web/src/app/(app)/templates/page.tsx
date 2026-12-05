"use client";
import {useEffect,useState,type FormEvent} from "react";
import {useApp} from "../../../components/Providers";
import {Alert,Empty,Loading} from "../../../components/ui";
import {api,errorText,type Project} from "../../../lib/api";
type T={id:string;channel:string;locale:string;name:string;subject:string;body:string;status:string;version:number;reviewNote:string|null};
export default function Templates(){
 const {locale,t}=useApp();const ar=locale==="ar";const [projects,setProjects]=useState<Project[]|null>(null);const [rows,setRows]=useState<T[]>([]);const [projectId,setProjectId]=useState("");const [channel,setChannel]=useState("email");const [name,setName]=useState("");const [subject,setSubject]=useState("Your verification code");const [body,setBody]=useState("Your verification code is {code}. It expires in {expiry_minutes} minutes.");const [err,setErr]=useState("");const [ok,setOk]=useState("");
 async function load(p:string){if(!p)return;const r=await api<T[]>("GET",`/v1/console/otp-templates?projectId=${p}`);if(r.ok&&r.data)setRows(r.data);else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');}
 useEffect(()=>{void api<Project[]>("GET","/v1/console/projects").then(r=>{if(r.ok&&r.data){setProjects(r.data);if(r.data[0]){setProjectId(r.data[0].id);void load(r.data[0].id);}}else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');});},[]);
 async function submit(e:FormEvent){e.preventDefault();setErr("");setOk("");const r=await api("POST","/v1/console/otp-templates",{body:{projectId,channel,locale,name,subject,body}});if(r.ok){setOk(ar?"تم إرسال القالب للمراجعة. لن يُستخدم قبل اعتماده.":"Template submitted for review. It will not be used until approved.");setName("");await load(projectId);}else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');}
 return <><div className="pagehead"><h1>{ar?"قوالب OTP":"OTP message templates"}</h1><p>{ar?"أنشئ قوالب البريد وواتساب. كل قالب مخصص يحتاج موافقة الإدارة قبل استخدامه.":"Create Email and WhatsApp templates. Every custom template requires admin approval before use."}</p></div>
 {err&&<Alert>{err}</Alert>}{ok&&<Alert kind="ok">{ok}</Alert>}
 {projects===null?<Loading/>:projects.length===0?<Empty title={ar?"أنشئ مشروعًا أولًا":"Create a project first"}/>:<>
 <form className="card" onSubmit={submit}><div className="field"><label>{ar?"المشروع":"Project"}</label><select value={projectId} onChange={e=>{setProjectId(e.target.value);void load(e.target.value);}}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
 <div className="row"><div className="field"><label>{ar?"القناة":"Channel"}</label><select value={channel} onChange={e=>setChannel(e.target.value)}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></div>
 <div className="field"><label>{ar?"الاسم":"Template name"}</label><input value={name} onChange={e=>setName(e.target.value)} required maxLength={80}/></div></div>
 {channel==="email"&&<div className="field"><label>{ar?"عنوان البريد":"Email subject"}</label><input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={160}/></div>}
 <div className="field"><label>{ar?"محتوى الرسالة":"Message body"}</label><textarea rows={5} value={body} onChange={e=>setBody(e.target.value)} maxLength={1200}/></div>
 <p className="hint">{ar?"المتغيرات المسموحة: {code} و {app_name} و {expiry_minutes}. يجب تضمين {code}.":"Allowed variables: {code}, {app_name}, {expiry_minutes}. {code} is required."}</p>
 <button className="btn" type="submit">{ar?"إرسال للمراجعة":"Submit for approval"}</button></form>
 <h2>{ar?"قوالب المشروع":"Project templates"}</h2>{rows.length===0?<Empty title={ar?"لا توجد قوالب بعد":"No templates yet"}/>:<div className="tablewrap"><table><thead><tr><th>Name</th><th>Channel</th><th>Locale</th><th>Status</th><th>Version</th><th>Review note</th></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td>{x.name}</td><td>{x.channel}</td><td>{x.locale}</td><td>{x.status}</td><td>{x.version}</td><td>{x.reviewNote??"—"}</td></tr>)}</tbody></table></div>}
 </>}</>;
}
