"use client";
import {useEffect,useState,type FormEvent} from "react";
import {useApp} from "../../../components/Providers";
import {Alert,Empty,Loading} from "../../../components/ui";
import {api,errorText,type Project} from "../../../lib/api";
type T={id:string;channel:string;locale:string;name:string;subject:string;body:string;status:string;version:number;isDefault:boolean;reviewNote:string|null};
export default function Templates(){
 const {locale,t}=useApp();const ar=locale==="ar";
 const copy=({
  en:{defaultNote:"Built-in templates are available in all six languages. An approved custom template is used only when selected as the default for its project, channel and language.",setDefault:"Set as default",currentDefault:"Current default",saved:"Default template updated."},
  ar:{defaultNote:"تتوفر قوالب مدمجة باللغات الست. لا يُستخدم القالب المخصص المعتمد إلا بعد اختياره كافتراضي للمشروع والقناة واللغة.",setDefault:"تعيين كافتراضي",currentDefault:"القالب الافتراضي الحالي",saved:"تم تحديث القالب الافتراضي."},
  ru:{defaultNote:"Встроенные шаблоны доступны на шести языках. Одобренный пользовательский шаблон используется только после выбора его по умолчанию для проекта, канала и языка.",setDefault:"Сделать шаблоном по умолчанию",currentDefault:"Текущий шаблон по умолчанию",saved:"Шаблон по умолчанию обновлён."},
  es:{defaultNote:"Hay plantillas integradas en seis idiomas. Una plantilla personalizada aprobada solo se usa al seleccionarla como predeterminada para el proyecto, canal e idioma.",setDefault:"Establecer como predeterminada",currentDefault:"Predeterminada actual",saved:"Se actualizó la plantilla predeterminada."},
  de:{defaultNote:"Integrierte Vorlagen sind in sechs Sprachen verfügbar. Eine genehmigte eigene Vorlage wird nur verwendet, wenn sie für Projekt, Kanal und Sprache als Standard ausgewählt ist.",setDefault:"Als Standard festlegen",currentDefault:"Aktuelle Standardvorlage",saved:"Standardvorlage aktualisiert."},
  zh:{defaultNote:"系统内置模板支持六种语言。已批准的自定义模板只有在被选为该项目、渠道和语言的默认模板后才会使用。",setDefault:"设为默认",currentDefault:"当前默认模板",saved:"默认模板已更新。"}
 } as const)[locale]??({defaultNote:"Built-in templates are available in all six languages.",setDefault:"Set as default",currentDefault:"Current default",saved:"Default template updated."});const [projects,setProjects]=useState<Project[]|null>(null);const [rows,setRows]=useState<T[]>([]);const [projectId,setProjectId]=useState("");const [channel,setChannel]=useState("email");const [name,setName]=useState("");const [subject,setSubject]=useState("Your verification code");const [body,setBody]=useState("Your verification code is {code}. It expires in {expiry_minutes} minutes.");const [err,setErr]=useState("");const [ok,setOk]=useState("");
 async function load(p:string){if(!p)return;const r=await api<T[]>("GET",`/v1/console/otp-templates?projectId=${p}`);if(r.ok&&r.data)setRows(r.data);else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');}
 useEffect(()=>{void api<Project[]>("GET","/v1/console/projects").then(r=>{if(r.ok&&r.data){setProjects(r.data);if(r.data[0]){setProjectId(r.data[0].id);void load(r.data[0].id);}}else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');});},[]);
 async function chooseDefault(id:string){setErr("");setOk("");const r=await api("POST",`/v1/console/otp-templates/${id}/default`);if(!r.ok){setErr(ar?"تعذر تغيير القالب الافتراضي.":"Could not change the default template.");return;}setOk(copy.saved);await load(projectId);}
 async function submit(e:FormEvent){e.preventDefault();setErr("");setOk("");const r=await api("POST","/v1/console/otp-templates",{body:{projectId,channel,locale,name,subject,body}});if(r.ok){setOk(ar?"تم إرسال القالب للمراجعة. لن يُستخدم قبل اعتماده.":"Template submitted for review. It will not be used until approved.");setName("");await load(projectId);}else setErr(ar?'تعذر إتمام الطلب. حاول مرة أخرى.':'The request failed. Please try again.');}
 return <><div className="pagehead"><h1>{ar?"قوالب OTP":"OTP message templates"}</h1><p>{ar?"أنشئ قوالب البريد وواتساب. كل قالب مخصص يحتاج موافقة الإدارة قبل استخدامه.":"Create Email and WhatsApp templates. Every custom template requires admin approval before use."}</p><p className="hint">{copy.defaultNote}</p></div>
 {err&&<Alert>{err}</Alert>}{ok&&<Alert kind="ok">{ok}</Alert>}
 {projects===null?<Loading/>:projects.length===0?<Empty title={ar?"أنشئ مشروعًا أولًا":"Create a project first"}/>:<>
 <form className="card" onSubmit={submit}><div className="field"><label>{ar?"المشروع":"Project"}</label><select value={projectId} onChange={e=>{setProjectId(e.target.value);void load(e.target.value);}}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
 <div className="row"><div className="field"><label>{ar?"القناة":"Channel"}</label><select value={channel} onChange={e=>setChannel(e.target.value)}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></div>
 <div className="field"><label>{ar?"الاسم":"Template name"}</label><input value={name} onChange={e=>setName(e.target.value)} required maxLength={80}/></div></div>
 {channel==="email"&&<div className="field"><label>{ar?"عنوان البريد":"Email subject"}</label><input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={160}/></div>}
 <div className="field"><label>{ar?"محتوى الرسالة":"Message body"}</label><textarea rows={5} value={body} onChange={e=>setBody(e.target.value)} maxLength={1200}/></div>
 <p className="hint">{ar?"المتغيرات المسموحة: {code} و {app_name} و {expiry_minutes}. يجب تضمين {code}.":"Allowed variables: {code}, {app_name}, {expiry_minutes}. {code} is required."}</p>
 <button className="btn" type="submit">{ar?"إرسال للمراجعة":"Submit for approval"}</button></form>
 <h2>{ar?"قوالب المشروع":"Project templates"}</h2>{rows.length===0?<Empty title={ar?"لا توجد قوالب بعد":"No templates yet"}/>:<div className="tablewrap"><table><thead><tr><th>Name</th><th>Channel</th><th>Locale</th><th>Status</th><th>Version</th><th>Default</th><th>Review note</th></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td>{x.name}</td><td>{x.channel}</td><td>{x.locale}</td><td>{x.status}</td><td>{x.version}</td><td>{x.status==="approved"?(x.isDefault?<span className="chip ok">{copy.currentDefault}</span>:<button className="btn ghost" type="button" onClick={()=>void chooseDefault(x.id)}>{copy.setDefault}</button>):"—"}</td><td>{x.reviewNote??"—"}</td></tr>)}</tbody></table></div>}
 </>}</>;
}
