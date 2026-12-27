import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { StaffManagementService } from "./staff-management.service";
@Controller("v1/admin/staff")
@UseGuards(AuthGuard)
export class StaffManagementController {
  constructor(private readonly service:StaffManagementService) {}
  @Get() list(@Req() r:AuthedRequest){return this.service.list(r.auth!);}
  @Post() @HttpCode(201) create(@Body() b:unknown,@Req() r:AuthedRequest){return this.service.create(r.auth!,b,r.ip??null);}
  @Get("permissions/catalog") catalog(@Req() r:AuthedRequest){return this.service.catalog(r.auth!);}
  @Patch(":id") @HttpCode(200) update(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){return this.service.update(r.auth!,id,b,r.ip??null);}
  @Post(":id/status") @HttpCode(200) status(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){return this.service.status(r.auth!,id,b,r.ip??null);}
  @Put(":id/roles") @HttpCode(200) roles(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){return this.service.roles(r.auth!,id,b,r.ip??null);}
  @Put(":id/permissions") @HttpCode(200) permissions(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){return this.service.permissions(r.auth!,id,b,r.ip??null);}
}
