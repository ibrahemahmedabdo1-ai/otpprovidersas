import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards, UnauthorizedException } from "@nestjs/common";
import { verifyBridgeSignature } from "./bridge-signature";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { WorkforceBridgeService } from "./workforce-bridge.service";

@Controller("v1/internal/workforce-bridge")
export class WorkforceBridgeCallbackController {
  constructor(private readonly bridge: WorkforceBridgeService) {}
  @Post(":id/decision") async decision(@Param("id") id: string,@Body() body: unknown,@Headers("x-bridge-timestamp") ts?: string,@Headers("x-bridge-signature") signature?: string) {
    const decision=(body as {decision?:unknown}|null)?.decision;
    const verdict=verifyBridgeSignature(process.env.WORKFORCE_BRIDGE_SECRET,id,decision,ts,signature);
    if(verdict!=="ok") throw new UnauthorizedException({error:verdict});
    return this.bridge.recordWorkforceDecision(id,decision as "approve"|"reject",ts as string);
  }
}

@Controller("v1/admin/workforce-bridge")
@UseGuards(AuthGuard)
export class WorkforceBridgeController {
  constructor(private readonly bridge: WorkforceBridgeService) {}
  @Get("requests") list(@Req() req: AuthedRequest) { return this.bridge.list(req.auth!); }
  @Post("requests") request(@Req() req: AuthedRequest) { return this.bridge.request(req.auth!,req.ip); }
  @Post("requests/:id/revoke") revoke(@Param("id") id: string,@Req() req: AuthedRequest) { return this.bridge.revoke(req.auth!,id,req.ip); }
  @Post("requests/:id/decision") decide(@Param("id") id: string,@Body() body: unknown,@Req() req: AuthedRequest) { return this.bridge.decide(req.auth!,id,body,req.ip); }
}
