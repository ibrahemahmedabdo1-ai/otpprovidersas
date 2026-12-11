import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { WorkforceBridgeService } from "./workforce-bridge.service";

@Controller("v1/admin/workforce-bridge")
@UseGuards(AuthGuard)
export class WorkforceBridgeController {
  constructor(private readonly bridge: WorkforceBridgeService) {}
  @Get("requests") list(@Req() req: AuthedRequest) { return this.bridge.list(req.auth!); }
  @Post("requests") request(@Req() req: AuthedRequest) { return this.bridge.request(req.auth!,req.ip); }
  @Post("requests/:id/decision") decide(@Param("id") id: string,@Body() body: unknown,@Req() req: AuthedRequest) { return this.bridge.decide(req.auth!,id,body,req.ip); }
}
