"use client";
import {useCallback,useEffect,useState,type FormEvent} from "react";
import {Alert,Field,Loading} from "../../../components/ui";
import {useApp} from "../../../components/Providers";
import {api,errorText,fmtDate} from "../../../lib/api";
type Staff={id:string;email:string;name:string;role:string;roles:string[];status:string;permissions:string[];createdAt:string};
type Permission={key:string;description:string;sensitive:boolean};
const labels:Record<string,string>={admin_staff:"Admin",support_staff:"Support"};
export default function StaffPage(){
 const {user,t}=useApp();const owner=user?.role==="super_admin";
 const [rows,setRows]=useState<Staff[]|null>(null),[catalog,setCatalog]=useState<Permission[]>([]),[err,setErr]=useState(""),[notice,setNotice]=useState("");
 const [email,setEmail]=useState(""),[name,setName]=useState(""),[password,setPassword]=useState(""),[newRoles,setNewRoles]=useState<string[]>(["support_staff"]);
 const [editing,setEditing]=useState<Staff|null>(null),[editName,setEditName]=useState(""),[editEmail,setEditEmail]=useState(""),[editRoles,setEditRoles]=useState<string[]>([]),[editPermissions,setEditPermissions]=useState<string[]>([]);
 const load=useCallback(async()=>{const [a,b]=await Promise.all([api<Staff[]>("GET","/v1/admin/staff"),api<Permission[]>("GET","/v1/admin/staff/permissions/catalog")]);if(a.ok&&a.data)setRows(a.data);else setErr(errorText(a));if(b.ok&&b.data)setCatalog(b.data);else setErr(x=>x||errorText(b));},[]);
 useEffect(()=>{if(owner)void load();},[owner,load]);
 const toggle=(list:string[],key:string,set:(v:string[])=>void)=>set(list.includes(key)?list.filter(x=>x!==key):[...list,key]);
 async function create(e:FormEvent){e.preventDefault();const r=await api("POST","/v1/admin/staff",{email:email.trim(),name:name.trim(),roles:newRoles,password});if(r.ok){setNotice("Staff account created; MFA required at first sign-in.");setEmail("");setName("");setPassword("");await load();}else setErr(errorText(r));}
 function edit(s:Staff){setEditing(s);setEditName(s.name);setEditEmail(s.email);setEditRoles(s.roles.filter(x=>x==="admin_staff"||x==="support_staff"));setEditPermissions(s.permissions);}
 async function saveProfile(){if(!editing)return;const r=await api("PATCH",`/v1/admin/staff/${editing.id}`,{name:editName.trim(),email:editEmail.trim()});if(r.ok){setNotice("Profile updated.");await load();}else setErr(errorText(r));}
 async function saveRoles(){if(!editing)return;const r=await api("PUT",`/v1/admin/staff/${editing.id}/roles`,{roles:editRoles});if(r.ok){setNotice("Roles updated.");await load();}else setErr(errorText(r));}
 async function savePermissions(){if(!editing)return;const r=await api("PUT",`/v1/admin/staff/${editing.id}/permissions`,{permissions:editPermissions});if(r.ok){setNotice("API permissions saved.");await load();}else setErr(errorText(r));}
 async function changeStatus(s:Staff){const status=s.status==="active"?"suspended":"active";const r=await api("POST",`/v1/admin/staff/${s.id}/status`,{status});if(r.ok){setNotice(status==="suspended"?"Suspended; all sessions revoked.":"Account activated.");await load();}else setErr(errorText(r));}
 if(!owner)return <Alert kind="warn">Only the authenticated Super Admin can manage staff access.</Alert>;
 return <>
  <div className="pagehead"><h1>{t("nav.staff")}</h1><p>Manage staff accounts, combined Admin + Support roles, detailed API permissions and status. Existing accounts are preserved.</p></div>
  {err&&<Alert>{err}</Alert>}{notice&&<Alert kind="ok">{notice}</Alert>}
  <section className="card" style={{marginBottom:"1rem"}}><h2>Create staff account</h2><form onSubmit={create}>
   <Field label="Email">{p=><input {...p} type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/>}</Field>
   <Field label="Display name">{p=><input {...p} required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>}</Field>
   <Field label="Initial password" hint="At least 12 characters. MFA required at first sign-in.">{p=><input {...p} type="password" required minLength={12} value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password"/>}</Field>
   <div className="field"><label>Roles (select one or both)</label><div className="row">{["admin_staff","support_staff"].map(k=><label key={k}><input type="checkbox" checked={newRoles.includes(k)} onChange={()=>toggle(newRoles,k,setNewRoles)}/> {labels[k]}</label>)}</div></div>
   <button className="btn" type="submit" disabled={!newRoles.length}>Create account</button>
  </form></section>
  <section className="card"><h2>Current staff</h2><p>Accounts are never deleted here. Suspending an account revokes every active session.</p>
   {rows===null?<Loading/>:rows.length===0?<p>No staff accounts found.</p>:<div className="tablewrap"><table><thead><tr><th>Email</th><th>Name</th><th>Roles</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>{rows.map(s=><tr key={s.id}><td>{s.email}</td><td>{s.name}</td><td>{s.roles.map(r=>labels[r]??r).join(" + ")}</td><td><span className={`chip ${s.status==="active"?"ok":"warn"}`}>{s.status}</span></td><td>{fmtDate(s.createdAt)}</td><td>{s.role!=="super_admin"&&s.id!==user?.id&&s.status!=="closed"?<><button className="btn small" onClick={()=>edit(s)}>Edit access</button>{" "}<button className="btn small ghost" onClick={()=>void changeStatus(s)}>{s.status==="active"?"Suspend":"Activate"}</button></>:<span className="muted">Protected</span>}</td></tr>)}</tbody></table></div>}
  </section>
  {editing&&<section className="card" style={{marginTop:"1rem"}}><div className="row"><h2>Edit {editing.email}</h2><button className="btn ghost small" onClick={()=>setEditing(null)}>Close</button></div>
   <h3>Profile</h3><Field label="Name">{p=><input {...p} value={editName} onChange={e=>setEditName(e.target.value)}/>}</Field><Field label="Email">{p=><input {...p} type="email" value={editEmail} onChange={e=>setEditEmail(e.target.value)}/>}</Field><button className="btn" onClick={()=>void saveProfile()}>Save profile</button>
   <h3>Roles</h3>{["admin_staff","support_staff"].map(k=><label key={k} style={{display:"block",margin:".4rem 0"}}><input type="checkbox" checked={editRoles.includes(k)} onChange={()=>toggle(editRoles,k,setEditRoles)}/> {labels[k]}</label>)}<button className="btn" disabled={!editRoles.length} onClick={()=>void saveRoles()}>Save roles</button>
   <h3>Detailed permissions</h3><p>These permissions are checked by the API on every protected request. Sensitive permissions are marked.</p>
   <div className="grid">{catalog.map(p=><label key={p.key} style={{display:"block",padding:".5rem",border:"1px solid var(--border, #ddd)",borderRadius:".5rem"}}><input type="checkbox" checked={editPermissions.includes(p.key)} onChange={()=>toggle(editPermissions,p.key,setEditPermissions)}/> <strong>{p.key}</strong>{p.sensitive?<span className="chip warn"> Sensitive</span>:null}<div className="muted">{p.description}</div></label>)}</div>
   <button className="btn" style={{marginTop:"1rem"}} onClick={()=>void savePermissions()}>Save permissions</button>
  </section>}
 </>;
}
