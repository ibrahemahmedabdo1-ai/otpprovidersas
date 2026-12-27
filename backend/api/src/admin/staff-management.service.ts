import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid, parseDisplayName, parseEmail, parsePassword } from "../auth/validators";
import { writeAudit } from "../common/audit";
import { hashPassword } from "../auth/password";
const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
const bad = (fields: Record<string,string>): never => { throw new BadRequestException({error:"validation_failed",fields}); };
@Injectable()
export class StaffManagementService {
  constructor(private readonly db: DbService) {}
  private owner(c: AuthContext) { if(c.role!=="super_admin" || !c.mfaVerified || c.mfaPending) throw new ForbiddenException({error:"forbidden"}); }
  private id(v:string) { if(!isUuid(v)) throw new NotFoundException({error:"not_found"}); return v; }
  private async target(c:AuthContext,id:string) {
    const r=await this.db.pool.query("SELECT role,email::text AS email,status FROM users WHERE id=$1::uuid AND role IN ('admin_staff','support_staff','super_admin')",[id]);
    if(!r.rows[0]) throw new NotFoundException({error:"not_found"});
    if(r.rows[0].status==="closed" || id===c.userId || r.rows[0].role==="super_admin" || (process.env.BOOTSTRAP_ADMIN_EMAIL && String(r.rows[0].email).toLowerCase()===process.env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase())) throw new ForbiddenException({error:"protected_staff_account"});
  }
  async list(c:AuthContext) {
    this.owner(c);
    const r=await this.db.pool.query(`SELECT u.id,u.email::text AS email,u.display_name AS name,u.role,u.status,u.created_at,
      COALESCE((SELECT array_agg(ro.key ORDER BY ro.key) FROM staff_assignments sa JOIN roles ro ON ro.id=sa.role_id WHERE sa.user_id=u.id),ARRAY[u.role]::text[]) AS roles,
      COALESCE((SELECT array_agg(ep.permission_key ORDER BY ep.permission_key) FROM (
        SELECT rp.permission_key FROM staff_assignments sa JOIN role_permissions rp ON rp.role_id=sa.role_id WHERE sa.user_id=u.id
        UNION SELECT permission_key FROM staff_permission_overrides WHERE user_id=u.id AND effect='grant'
        EXCEPT SELECT permission_key FROM staff_permission_overrides WHERE user_id=u.id AND effect='revoke'
      ) ep),ARRAY[]::text[]) AS permissions
      FROM users u WHERE u.role IN ('admin_staff','support_staff','super_admin') ORDER BY u.created_at`);
    return r.rows.map(x=>({id:x.id,email:x.email,name:x.name,role:x.role,roles:x.roles,status:x.status,permissions:x.permissions,createdAt:x.created_at}));
  }
  async catalog(c:AuthContext) {
    this.owner(c); const r=await this.db.pool.query("SELECT key,description,sensitive FROM permissions ORDER BY sensitive DESC,key");
    return r.rows.map(x=>({key:x.key,description:x.description,sensitive:x.sensitive}));
  }
  async update(c:AuthContext,idRaw:string,body:unknown,ip:string|null) {
    this.owner(c); const id=this.id(idRaw); await this.target(c,id); const b=obj(body); const sets:string[]=[]; const values:unknown[]=[];
    if(b.name!==undefined){const n=parseDisplayName(b.name);if(!n.ok){bad({name:n.error});}else{values.push(n.value);sets.push(`display_name=$${values.length}`);}}
    if(b.email!==undefined){const e=parseEmail(b.email);if(!e.ok){bad({email:e.error});}else{values.push(e.value);sets.push(`email=$${values.length}::citext`);}}
    if(!sets.length)bad({staff:"Provide a name or email"}); values.push(id);
    await this.db.pool.query(`UPDATE users SET ${sets.join(",")},updated_at=now() WHERE id=$${values.length}::uuid`,values);
    await writeAudit(this.db.pool,{actorId:c.userId,action:"admin.staff_updated",subjectType:"user",subjectId:id,ip,meta:{fields:sets.map(x=>x.split("=")[0])}}); return {updated:true};
  }
  async status(c:AuthContext,idRaw:string,body:unknown,ip:string|null) {
    this.owner(c); const id=this.id(idRaw); await this.target(c,id); const status=obj(body).status;
    if(status!=="active" && status!=="suspended")bad({status:"Choose active or suspended"});
    await this.db.tx(async tx=>{
      await tx.query("UPDATE users SET status=$2::text,updated_at=now() WHERE id=$1::uuid",[id,status]);
      if(status==="suspended")await tx.query("UPDATE sessions SET revoked_at=COALESCE(revoked_at,now()),revoked_reason='Staff account suspended' WHERE user_id=$1::uuid AND revoked_at IS NULL",[id]);
      await writeAudit(tx,{actorId:c.userId,action:status==="active"?"admin.staff_activated":"admin.staff_suspended",subjectType:"user",subjectId:id,ip,meta:{status,sessionsRevoked:status==="suspended"}});
    }); return {status};
  }
  async roles(c:AuthContext,idRaw:string,body:unknown,ip:string|null) {
    this.owner(c); const id=this.id(idRaw); await this.target(c,id); const raw=obj(body).roles;
    const roles=Array.isArray(raw)?[...new Set(raw)]:[];
    if(!roles.length || roles.some(x=>x!=="admin_staff" && x!=="support_staff"))bad({roles:"Select Admin, Support, or both"});
    const primary=roles.includes("admin_staff")?"admin_staff":"support_staff";
    await this.db.tx(async tx=>{
      await tx.query("UPDATE users SET role=$2::text,mfa_required=true,updated_at=now() WHERE id=$1::uuid",[id,primary]);
      await tx.query("DELETE FROM staff_assignments WHERE user_id=$1::uuid",[id]);
      await tx.query("INSERT INTO staff_assignments(user_id,role_id,granted_by) SELECT $1::uuid,id,$2::uuid FROM roles WHERE key=ANY($3::text[])",[id,c.userId,roles]);
      await writeAudit(tx,{actorId:c.userId,action:"admin.staff_roles_updated",subjectType:"user",subjectId:id,ip,meta:{roles,primaryRole:primary}});
    }); return {roles,primaryRole:primary};
  }
  async permissions(c:AuthContext,idRaw:string,body:unknown,ip:string|null) {
    this.owner(c); const id=this.id(idRaw); await this.target(c,id); const raw=obj(body).permissions;
    const requested=Array.isArray(raw)?[...new Set(raw)]:[];
    if(requested.some(x=>typeof x!=="string"))bad({permissions:"Permission keys must be strings"});
    await this.db.tx(async tx=>{
      const valid=await tx.query("SELECT key FROM permissions"); const keys=new Set(valid.rows.map(x=>x.key as string));
      if(requested.some(x=>!keys.has(x as string)))bad({permissions:"Unknown permission key"});
      const base=await tx.query("SELECT DISTINCT rp.permission_key FROM staff_assignments sa JOIN role_permissions rp ON rp.role_id=sa.role_id WHERE sa.user_id=$1::uuid",[id]);
      const baseline=new Set(base.rows.map(x=>x.permission_key as string)); const selected=new Set(requested as string[]);
      await tx.query("DELETE FROM staff_permission_overrides WHERE user_id=$1::uuid",[id]);
      for(const key of keys){const wants=selected.has(key),has=baseline.has(key);if(wants!==has)await tx.query("INSERT INTO staff_permission_overrides(user_id,permission_key,effect,granted_by) VALUES($1::uuid,$2::text,$3::text,$4::uuid)",[id,key,wants?"grant":"revoke",c.userId]);}
      await writeAudit(tx,{actorId:c.userId,action:"admin.staff_permissions_updated",subjectType:"user",subjectId:id,ip,meta:{permissionCount:selected.size}});
    }); return {updated:true,permissionCount:requested.length};
  }

  async create(c:AuthContext,body:unknown,ip:string|null) {
    this.owner(c); const b=obj(body); const raw=Array.isArray(b.roles)?[...new Set(b.roles)]:[b.role];
    if(!raw.length || raw.some(x=>x!=="admin_staff" && x!=="support_staff"))bad({roles:"Select Admin, Support, or both"});
    const e=parseEmail(b.email);if(!e.ok)throw new BadRequestException({error:"validation_failed",fields:{email:e.error}});const email=e.value;
    const n=parseDisplayName(b.name);if(!n.ok)throw new BadRequestException({error:"validation_failed",fields:{name:n.error}});const name=n.value;
    const p=parsePassword(typeof b.password==="string"?b.password:"",email);if(!p.ok)throw new BadRequestException({error:"validation_failed",fields:{password:p.error}});const hash=await hashPassword(p.value);
    const primary=raw.includes("admin_staff")?"admin_staff":"support_staff";
    return this.db.tx(async tx=>{
      const r=await tx.query("INSERT INTO users(email,password_hash,display_name,role,status,email_verified_at,mfa_required) VALUES($1::citext,$2::text,$3::text,$4::text,'active',now(),true) ON CONFLICT(email) DO NOTHING RETURNING id",[email,hash,name,primary]);
      if(!r.rows[0])throw new ConflictException({error:"email_taken"});const id=r.rows[0].id as string;
      await tx.query("INSERT INTO staff_assignments(user_id,role_id,granted_by) SELECT $1::uuid,id,$2::uuid FROM roles WHERE key=ANY($3::text[])",[id,c.userId,raw]);
      await writeAudit(tx,{actorId:c.userId,action:"admin.staff_created",subjectType:"user",subjectId:id,ip,meta:{roles:raw,primaryRole:primary}});
      return {id,email,role:primary,roles:raw};
    });
  }

}
