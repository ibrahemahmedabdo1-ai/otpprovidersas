import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { isUuid } from "../auth/validators";
import { writeAudit } from "../common/audit";

const legacy = ["{code}","{app_name}","{expiry_minutes}"];
const common = ["{{company_name}}","{{otp_code}}","{{customer_name}}","{{expiry_minutes}}"];
const allowed = { email: [...legacy,...common,"{{support_email}}","{{website_url}}"], whatsapp: [...legacy,...common] };
function cleanText(v: unknown, min: number, max: number, field: string): string {
  if (typeof v !== "string") throw new BadRequestException({error:"validation_failed",fields:{[field]:"Text required"}});
  const s=v.trim();
  if (s.length<min || s.length>max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) throw new BadRequestException({error:"validation_failed",fields:{[field]:`Must be ${min}-${max} characters`}});
  return s;
}
function validateText(text: string, channel: "email"|"whatsapp") {
  const tokens=text.match(/\{\{[^{}]*\}\}|\{[^{}]+\}/g) ?? [];
  if (tokens.some(t=>!allowed[channel].includes(t))) throw new BadRequestException({error:"invalid_template_placeholders",allowed:allowed[channel],required:"{{otp_code}}"});
}
function validateBody(body: string, channel: "email"|"whatsapp") {
  validateText(body,channel);
  if (!body.includes("{{otp_code}}") && !body.includes("{code}")) throw new BadRequestException({error:"invalid_template_placeholders",allowed:allowed[channel],required:"{{otp_code}}"});
}
@Injectable()
export class OtpTemplatesService {
  constructor(private readonly db:DbService) {}
  private customer(c:AuthContext) { if(c.role!=="customer" || !c.organizationId) throw new ForbiddenException({error:"forbidden"}); }
  private staff(c:AuthContext) { if(!["admin_staff","super_admin"].includes(c.role)) throw new ForbiddenException({error:"forbidden"}); }

  async customerList(c:AuthContext, projectRaw:string) {
    this.customer(c);
    if(!isUuid(projectRaw)) throw new NotFoundException({error:"not_found"});
    const owned=await this.db.pool.query("SELECT id FROM projects WHERE id=$1::uuid AND organization_id=$2::uuid",[projectRaw,c.organizationId]);
    if(!owned.rowCount) throw new NotFoundException({error:"not_found"});
    const r=await this.db.pool.query(`SELECT id,channel,locale,name,subject,body,status,version,is_default AS "isDefault",review_note AS "reviewNote",created_at AS "createdAt"
      FROM otp_message_templates WHERE project_id=$1::uuid ORDER BY created_at DESC LIMIT 100`,[projectRaw]);
    return r.rows;
  }
  async customerCreate(c:AuthContext, body:unknown) {
    this.customer(c);
    const b=(body??{}) as Record<string,unknown>;
    const projectId=typeof b.projectId==="string"&&isUuid(b.projectId)?b.projectId:"";
    if(!projectId) throw new BadRequestException({error:"project_required"});
    const owned=await this.db.pool.query("SELECT id FROM projects WHERE id=$1::uuid AND organization_id=$2::uuid",[projectId,c.organizationId]);
    if(!owned.rowCount) throw new NotFoundException({error:"project_not_found"});
    const channel=b.channel==="email"||b.channel==="whatsapp"?b.channel:null;
    const locale=typeof b.locale==="string"&&["en","ar","ru","es","de","zh"].includes(b.locale)?b.locale:"en";
    if(!channel) throw new BadRequestException({error:"invalid_channel"});
    const name=cleanText(b.name,2,80,"name"), subject=channel==="email"?cleanText(b.subject??"Your {{company_name}} verification code",1,160,"subject"):"";
    const bodyText=cleanText(b.body,1,1200,"body"); validateBody(bodyText,channel); if(subject) validateText(subject,channel);
    const r=await this.db.tx(async q=>{
      const latest=await q.query("SELECT COALESCE(max(version),0)::int AS version FROM otp_message_templates WHERE project_id=$1 AND channel=$2 AND locale=$3 AND name=$4",[projectId,channel,locale,name]);
      const version=Number(latest.rows[0].version)+1;
      const ins=await q.query(`INSERT INTO otp_message_templates(project_id,channel,locale,name,subject,body,status,version,created_by)
        VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8) RETURNING id,status,version`,[projectId,channel,locale,name,subject,bodyText,version,c.userId]);
      await writeAudit(q,{actorId:c.userId,action:"otp_template.submitted",subjectType:"otp_template",subjectId:String(ins.rows[0].id),ip:null,meta:{channel,locale,version}});
      return ins.rows[0];
    });
    return r;
  }
  async adminList(c:AuthContext,statusRaw?:string) {
    this.staff(c);
    const status=["pending","approved","rejected"].includes(String(statusRaw))?statusRaw:null;
    const r=await this.db.pool.query(`SELECT t.id,t.project_id AS "projectId",p.name AS "projectName",o.name AS organization,t.channel,t.locale,t.name,t.subject,t.body,t.status,t.version,t.is_default AS "isDefault",t.review_note AS "reviewNote",t.created_at AS "createdAt",COALESCE(u.email::text,'') AS "createdBy"
      FROM otp_message_templates t JOIN projects p ON p.id=t.project_id JOIN organizations o ON o.id=p.organization_id LEFT JOIN users u ON u.id=t.created_by
      WHERE ($1::text IS NULL OR t.status=$1) ORDER BY CASE WHEN t.status='pending' THEN 0 ELSE 1 END,t.created_at DESC LIMIT 300`,[status]);
    return r.rows;
  }
  async review(c:AuthContext,idRaw:string,body:unknown,ip?:string) {
    this.staff(c);
    if(!isUuid(idRaw)) throw new NotFoundException({error:"not_found"});
    const b=(body??{}) as Record<string,unknown>, decision=b.decision;
    if(decision!=="approve"&&decision!=="reject") throw new BadRequestException({error:"invalid_decision"});
    const note=typeof b.note==="string"?b.note.trim().slice(0,500):"";
    return this.db.tx(async q=>{
      const found=await q.query("SELECT * FROM otp_message_templates WHERE id=$1::uuid FOR UPDATE",[idRaw]);
      const t=found.rows[0]; if(!t) throw new NotFoundException({error:"not_found"});
      if(t.status!=="pending") throw new BadRequestException({error:"template_already_reviewed"});
      if(decision==="approve") {
        await q.query("UPDATE otp_message_templates SET is_default=false,updated_at=now() WHERE project_id=$1 AND channel=$2 AND locale=$3 AND is_default=true",[t.project_id,t.channel,t.locale]);
      }
      const updated=await q.query(`UPDATE otp_message_templates SET status=$2,reviewed_by=$3,review_note=NULLIF($4,''),approved_at=CASE WHEN $2='approved' THEN now() ELSE NULL END,is_default=($2='approved'),updated_at=now() WHERE id=$1::uuid RETURNING id,status,version,is_default AS "isDefault"`,[idRaw,decision==="approve"?"approved":"rejected",c.userId,note]);
      await writeAudit(q,{actorId:c.userId,action:decision==="approve"?"otp_template.approved":"otp_template.rejected",subjectType:"otp_template",subjectId:idRaw,ip:ip??null,meta:{note,version:t.version}});
      return updated.rows[0];
    });
  }
  async setDefault(c:AuthContext,idRaw:string,ip?:string) {
    this.customer(c);
    if(!isUuid(idRaw)) throw new NotFoundException({error:"not_found"});
    return this.db.tx(async q=>{
      const candidate=await q.query(`SELECT t.id,t.project_id,t.channel,t.locale
        FROM otp_message_templates t JOIN projects p ON p.id=t.project_id
        WHERE t.id=$1::uuid AND p.organization_id=$2::uuid AND t.status='approved'
        FOR UPDATE OF t`,[idRaw,c.organizationId]);
      const t=candidate.rows[0];
      if(!t) throw new NotFoundException({error:"approved_template_not_found"});
      const lockKey=[t.project_id,t.channel,t.locale].join(":");
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1::text))",[lockKey]);
      await q.query("UPDATE otp_message_templates SET is_default=false,updated_at=now() WHERE project_id=$1 AND channel=$2 AND locale=$3 AND is_default=true",[t.project_id,t.channel,t.locale]);
      await q.query("UPDATE otp_message_templates SET is_default=true,updated_at=now() WHERE id=$1::uuid",[idRaw]);
      await writeAudit(q,{actorId:c.userId,action:"otp_template.default_changed",subjectType:"otp_template",subjectId:idRaw,ip:ip??null,meta:{projectId:t.project_id,channel:t.channel,locale:t.locale}});
      return {id:idRaw,isDefault:true};
    });
  }

  /** Delete a template that is not the live default. Customers only their own organization's; staff any. Audited. */
  async remove(c:AuthContext,idRaw:string,ip?:string) {
    const isStaff=["admin_staff","super_admin"].includes(c.role);
    if(!isStaff) this.customer(c);
    if(!isUuid(idRaw)) throw new NotFoundException({error:"not_found"});
    return this.db.tx(async q=>{
      const found=await q.query(`SELECT t.id,t.status,t.is_default AS "isDefault",t.project_id,t.channel,t.locale,t.version
        FROM otp_message_templates t JOIN projects p ON p.id=t.project_id
        WHERE t.id=$1::uuid AND ($2::uuid IS NULL OR p.organization_id=$2::uuid) FOR UPDATE OF t`,[idRaw,isStaff?null:c.organizationId]);
      const t=found.rows[0]; if(!t) throw new NotFoundException({error:"not_found"});
      if(t.isDefault) throw new BadRequestException({error:"default_template_cannot_be_deleted"});
      await q.query("DELETE FROM otp_message_templates WHERE id=$1::uuid",[idRaw]);
      await writeAudit(q,{actorId:c.userId,action:"otp_template.deleted",subjectType:"otp_template",subjectId:idRaw,ip:ip??null,meta:{status:t.status,channel:t.channel,locale:t.locale,version:t.version}});
      return {id:idRaw,deleted:true};
    });
  }

  async approved(projectId:string,channel:"email"|"whatsapp",locale:string) {
    const r=await this.db.pool.query("SELECT subject,body FROM otp_message_templates WHERE project_id=$1::uuid AND channel=$2 AND locale=$3 AND status='approved' AND is_default=true LIMIT 1",[projectId,channel,locale]);
    return r.rows[0]??null;
  }
}
