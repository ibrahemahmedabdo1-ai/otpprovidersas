import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
const supportActor = (req: AuthedRequest) => ({ ...req.auth!, role: "support_staff", roles: ["support_staff"] });
import { TicketsService } from "./tickets.service";

/** Customer side: own organization's tickets only. */
@Controller("v1/console/tickets")
@UseGuards(AuthGuard)
export class CustomerTicketsController {
  constructor(private readonly t: TicketsService) {}
  @Get() list(@Req() req: AuthedRequest) { return this.t.customerList(req.auth!); }
  @Post() @HttpCode(201) create(@Body() body: unknown, @Req() req: AuthedRequest) { return this.t.customerCreate(req.auth!, body, req.ip); }
  @Get(":id") get(@Param("id") id: string, @Req() req: AuthedRequest) { return this.t.customerGet(req.auth!, id); }
  @Post(":id/assist") @HttpCode(200) assist(@Param("id") id: string, @Req() req: AuthedRequest) { return this.t.assist(req.auth!, id); }
  @Post(":id/reply") @HttpCode(200) reply(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) { return this.t.customerReply(req.auth!, id, body, req.ip); }
}

/** Staff side (MFA-verified sessions only, enforced by AuthGuard). */
@Controller("v1/support/tickets")
@UseGuards(AuthGuard)
export class SupportTicketsController {
  constructor(private readonly t: TicketsService) {}
  @Get() list(@Req() req: AuthedRequest, @Query("status") status?: string) { return this.t.staffList(supportActor(req), status); }
  @Get("email-inbox") emailInbox(@Req() req: AuthedRequest) { return this.t.adminInboundEmailList(supportActor(req)); }
  @Get(":id") get(@Param("id") id: string, @Req() req: AuthedRequest) { return this.t.staffGet(supportActor(req), id); }
  @Post(":id/ai-draft") @HttpCode(200) aiDraft(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) { return this.t.aiDraft(supportActor(req), id, body); }
  @Post(":id/reply") @HttpCode(200) reply(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) { return this.t.staffPost(supportActor(req), id, false, body, req.ip); }
  @Post(":id/notes") @HttpCode(200) note(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) { return this.t.staffPost(supportActor(req), id, true, body, req.ip); }
  @Post(":id/assign") @HttpCode(200) assign(@Param("id") id: string, @Req() req: AuthedRequest) { return this.t.assignToMe(supportActor(req), id, req.ip); }
  @Post(":id/status") @HttpCode(200) status(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) { return this.t.setStatus(supportActor(req), id, body, req.ip); }
}
