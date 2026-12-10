import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { OtpTemplatesService } from "./otp-templates.service";

@Controller("v1/console/otp-templates")
@UseGuards(AuthGuard)
export class CustomerOtpTemplatesController {
  constructor(private readonly s:OtpTemplatesService) {}
  @Get() list(@Req() r:AuthedRequest,@Query("projectId") p:string) { return this.s.customerList(r.auth!,p); }
  @Post() @HttpCode(201) create(@Req() r:AuthedRequest,@Body() b:unknown) { return this.s.customerCreate(r.auth!,b); }
  @Post(":id/default") @HttpCode(200) setDefault(@Req() r:AuthedRequest,@Param("id") id:string) { return this.s.setDefault(r.auth!,id,r.ip); }
  @Delete(":id") @HttpCode(200) remove(@Req() r:AuthedRequest,@Param("id") id:string) { return this.s.remove(r.auth!,id,r.ip); }
}
@Controller("v1/admin/otp-templates")
@UseGuards(AuthGuard)
export class AdminOtpTemplatesController {
  constructor(private readonly s:OtpTemplatesService) {}
  @Get() list(@Req() r:AuthedRequest,@Query("status") status?:string) { return this.s.adminList(r.auth!,status); }
  @Post(":id/review") @HttpCode(200) review(@Req() r:AuthedRequest,@Param("id") id:string,@Body() b:unknown) { return this.s.review(r.auth!,id,b,r.ip); }
  @Delete(":id") @HttpCode(200) remove(@Req() r:AuthedRequest,@Param("id") id:string) { return this.s.remove(r.auth!,id,r.ip); }
}
