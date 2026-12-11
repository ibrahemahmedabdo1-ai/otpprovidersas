import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards, UnauthorizedException, BadRequestException } from "@nestjs/common";\nimport { createHmac, timingSafeEqual } from "node:crypto";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { WorkforceBridgeService } from "./workforce-bridge.service";

@Controller("v1/internal/workforce-bridge")\nexport class WorkforceBridgeCallbackController {\n  constructor(private readonly bridge: WorkforceBridgeService) {}\n  @Post(":id/decision") async decision(@Param("id") id: string,@Body() body: unknown,@Headers("x-bridge-timestamp") ts?: string,@Headers("x-bridge-signature") signature?: string) {\n    const secret=process.env.WORKFORCE_BRIDGE_SECRET;\n    const decision=(body as {decision?:unknown}|null)?.decision;\n    if(!secret || !ts || !signature || !/^\\d{10,13}$/.test(ts) || (decision!=="approve" && decision!=="reject")) throw new UnauthorizedException({error:"bridge_auth_required"});\n    const stamp=Number(ts); const millis=stamp<1e12?stamp*1000:stamp;\n    if(Math.abs(Date.now()-millis)>5*60*1000) throw new UnauthorizedException({error:"bridge_signature_expired"});\n    const expected=createHmac("sha256",secret).update(id+"."+decision+"."+ts).digest("hex");\n    const a=Buffer.from(expected,"hex"),b=Buffer.from(signature,"hex");\n    if(a.length!==b.length || !timingSafeEqual(a,b)) throw new UnauthorizedException({error:"bridge_signature_invalid"});\n    return this.bridge.recordWorkforceDecision(id,decision,ts);\n  }\n}\n\n@Controller("v1/admin/workforce-bridge")
@UseGuards(AuthGuard)
export class WorkforceBridgeController {
  constructor(private readonly bridge: WorkforceBridgeService) {}
  @Get("requests") list(@Req() req: AuthedRequest) { return this.bridge.list(req.auth!); }
  @Post("requests") request(@Req() req: AuthedRequest) { return this.bridge.request(req.auth!,req.ip); }
  @Post("requests/:id/decision") decide(@Param("id") id: string,@Body() body: unknown,@Req() req: AuthedRequest) { return this.bridge.decide(req.auth!,id,body,req.ip); }
}
