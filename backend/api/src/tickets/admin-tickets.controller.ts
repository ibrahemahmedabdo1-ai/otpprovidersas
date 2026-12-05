import { Controller, Get, ForbiddenException, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { TicketsService } from "./tickets.service";

/** Admin-only inbox alias used by the Admin Web ticket register. */
@Controller("v1/admin/tickets")
@UseGuards(AuthGuard)
export class AdminTicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get("email-inbox")
  emailInbox(@Req() req: AuthedRequest) { return this.tickets.adminInboundEmailList(req.auth!); }

  @Get()
  list(@Req() req: AuthedRequest, @Query("status") status?: string) {
    const role = req.auth?.role;
    if (role !== "admin_staff" && role !== "super_admin") {
      throw new ForbiddenException({ error: "forbidden" });
    }
    return this.tickets.staffList(req.auth!, status);
  }
}
