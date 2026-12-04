import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { CustomerVerificationService } from "./customer-verification.service";

@Controller("v1/console/verification")
@UseGuards(AuthGuard)
export class CustomerVerificationController {
  constructor(private readonly service: CustomerVerificationService) {}
  @Get() get(@Req() req: AuthedRequest) { return this.service.get(req.auth!); }
  @Post() @HttpCode(202) submit(@Body() body: unknown, @Req() req: AuthedRequest) { return this.service.submit(req.auth!, body, req.ip); }
}
