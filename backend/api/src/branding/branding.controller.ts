import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { BrandingService } from "./branding.service";

@Controller("v1/console/branding")
@UseGuards(AuthGuard)
export class CustomerBrandingController {
  constructor(private readonly s: BrandingService) {}
  @Get() get(@Req() r: AuthedRequest) { return this.s.get(r.auth!); }
  @Post() @HttpCode(200) save(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.save(r.auth!, b, r.ip); }
  @Get("preview") preview(@Req() r: AuthedRequest, @Query("locale") locale?: string) { return this.s.preview(r.auth!, locale); }
}
@Controller("v1/admin/branding")
@UseGuards(AuthGuard)
export class AdminBrandingController {
  constructor(private readonly s: BrandingService) {}
  @Get() list(@Req() r: AuthedRequest, @Query("status") status?: string) { return this.s.adminList(r.auth!, status); }
  @Get(":id/history") history(@Req() r: AuthedRequest, @Param("id") id: string) { return this.s.history(r.auth!, id); }
  @Post(":id/review") @HttpCode(200) review(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.s.review(r.auth!, id, b, r.ip); }
}
