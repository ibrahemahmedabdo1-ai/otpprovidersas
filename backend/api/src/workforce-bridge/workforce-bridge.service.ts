import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DbService } from "../db.service";
import type { AuthContext } from "../auth/auth.service";
import { writeAudit } from "../common/audit";
import { cleanIp } from "../common/ip";

@Injectable()
export class WorkforceBridgeService {
  constructor(private readonly db:DbService){}
  private owner(ctx:AuthContext){if(ctx.role!=="super_admin"||!ctx.mfaVerified||ctx.mfaPending)throw new ForbiddenException({error:"super_admin_mfa_required"});}
  async list(ctx:AuthContext){
    this.owner(ctx);
    const r=await this.db.pool.query("SELECT id,scope,policy_version,otp_owner_status,workforce_owner_status,workforce_decision_ref,CASE WHEN status IN ('pending','approved') AND expires_at<=now() THEN 'expired' ELSE status END AS status,expires_at,created_at,otp_decided_at,workforce_decided_at,revoked_at FROM workforce_bridge_requests ORDER BY created_at DESC LIMIT 30");
    return {requests:r.rows};
  }
  async listPendingForWorkforce(){
    const r=await this.db.pool.query("SELECT id,scope,policy_version,status,expires_at,created_at FROM workforce_bridge_requests WHERE status='pending' AND workforce_owner_status='pending' AND expires_at>now() ORDER BY created_at ASC LIMIT 30");
    return {requests:r.rows};
  }
  async request(ctx:AuthContext,ip?:string){
    this.owner(ctx);const id=randomUUID();
    return this.db.tx(async c=>{
      await c.query("INSERT INTO workforce_bridge_requests(id,requested_by,scope,policy_version) VALUES($1,$2,'aggregate_status_read','v1')",[id,ctx.userId]);
      await c.query("INSERT INTO workforce_bridge_audit(request_id,actor_id,event) VALUES($1,$2,'requested')",[id,ctx.userId]);
      await writeAudit(c,{actorId:ctx.userId,action:"workforce_bridge.requested",subjectType:"workforce_bridge",subjectId:id,ip:cleanIp(ip),meta:{scope:"aggregate_status_read",policyVersion:"v1"}});
      return {id,scope:"aggregate_status_read",status:"pending",requiresWorkforceOwnerApproval:true,requiresOtpProviderOwnerApproval:true,credentialIssued:false};
    });
  }
  async revoke(ctx:AuthContext,id:string,ip?:string){
    this.owner(ctx);if(!/^[0-9a-f-]{36}$/i.test(id))throw new NotFoundException({error:"not_found"});
    return this.db.tx(async c=>{
      const q=await c.query("SELECT id,status FROM workforce_bridge_requests WHERE id=$1 FOR UPDATE",[id]);const row=q.rows[0];
      if(!row)throw new NotFoundException({error:"not_found"});if(row.status!=="pending"&&row.status!=="approved")throw new ConflictException({error:"request_not_revocable"});
      await c.query("UPDATE workforce_bridge_requests SET status='revoked',revoked_by=$2,revoked_at=now(),updated_at=now() WHERE id=$1",[id,ctx.userId]);
      await c.query("INSERT INTO workforce_bridge_audit(request_id,actor_id,event) VALUES($1,$2,'revoked')",[id,ctx.userId]);
      await writeAudit(c,{actorId:ctx.userId,action:"workforce_bridge.revoked",subjectType:"workforce_bridge",subjectId:id,ip:cleanIp(ip),meta:{previousStatus:row.status}});
      return {id,status:"revoked",credentialIssued:false};
    });
  }
  async recordWorkforceDecision(id:string,decision:"approve"|"reject",actorRef:string){
    if(!/^[0-9a-f-]{36}$/i.test(id)||!/^[0-9a-f-]{36}$/i.test(actorRef))throw new BadRequestException({error:"invalid_owner_reference"});
    return this.db.tx(async c=>{
      const q=await c.query("SELECT id,status,expires_at,workforce_owner_status FROM workforce_bridge_requests WHERE id=$1 FOR UPDATE",[id]);const row=q.rows[0];
      if(!row)throw new NotFoundException({error:"not_found"});
      if(row.status!=="pending"||row.workforce_owner_status!=="pending"||new Date(row.expires_at).getTime()<=Date.now())throw new ConflictException({error:"request_not_pending_or_already_decided"});
      const status=decision==="approve"?"approved":"rejected";
      await c.query("UPDATE workforce_bridge_requests SET workforce_owner_status=$2,workforce_decision_ref=$3,workforce_decided_at=now(),updated_at=now() WHERE id=$1",[id,status,actorRef]);
      await c.query("INSERT INTO workforce_bridge_audit(request_id,actor_ref,event) VALUES($1,$2,$3)",[id,actorRef,decision==="approve"?"workforce_approved":"workforce_rejected"]);
      await writeAudit(c,{actorId:null,action:"workforce_bridge.workforce_owner_"+decision,subjectType:"workforce_bridge",subjectId:id,ip:null,meta:{actorRef,decision,requestId:id,decidedAt:new Date().toISOString(),credentialIssued:false,readAccessEnabled:false}});
      return {id,workforceOwnerStatus:status,workforceOwnerRef:actorRef,otpOwnerDecisionStillRequired:true,credentialIssued:false};
    });
  }
  async decide(ctx:AuthContext,id:string,body:unknown,ip?:string){
    this.owner(ctx);if(!/^[0-9a-f-]{36}$/i.test(id))throw new NotFoundException({error:"not_found"});
    const decision=(body as {decision?:unknown}|null)?.decision;if(decision!=="approve"&&decision!=="reject")throw new BadRequestException({error:"invalid_decision"});
    return this.db.tx(async c=>{
      const q=await c.query("SELECT id,status,expires_at,workforce_owner_status FROM workforce_bridge_requests WHERE id=$1 FOR UPDATE",[id]);const row=q.rows[0];
      if(!row)throw new NotFoundException({error:"not_found"});
      if(row.status!=="pending"||new Date(row.expires_at).getTime()<=Date.now())throw new ConflictException({error:"request_not_pending_or_expired"});
      if(decision==="approve"&&row.workforce_owner_status!=="approved")throw new ConflictException({error:"workforce_owner_approval_required",message:"يلزم اعتماد مالك AI Workforce أولاً."});
      const status=decision==="approve"?"approved":"rejected";
      await c.query("UPDATE workforce_bridge_requests SET otp_owner_status=$2,status=$3,otp_decided_by=$4,otp_decided_at=now(),updated_at=now() WHERE id=$1",[id,status,status,ctx.userId]);
      await c.query("INSERT INTO workforce_bridge_audit(request_id,actor_id,event) VALUES($1,$2,$3)",[id,ctx.userId,decision==="approve"?"otp_approved":"otp_rejected"]);
      await writeAudit(c,{actorId:ctx.userId,action:"workforce_bridge."+status,subjectType:"workforce_bridge",subjectId:id,ip:cleanIp(ip),meta:{scope:"aggregate_status_read",credentialIssued:false}});
      return {id,status,credentialIssued:false,nextStep:status==="approved"?"credential_provisioning_not_implemented":"none"};
    });
  }
}
