import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { InvoiceService } from "./invoice.service";

@Controller("v1/admin/invoices")
@UseGuards(AuthGuard)
export class InvoiceController {
  constructor(private readonly invoices: InvoiceService) {}
  @Get("customers") customers(@Req() r:AuthedRequest){ return this.invoices.customers(r.auth!); }
  @Get() list(@Req() r:AuthedRequest){ return this.invoices.list(r.auth!); }
  @Post() @HttpCode(201) create(@Body() b:unknown,@Req() r:AuthedRequest){ return this.invoices.create(r.auth!,b,r.ip); }
  @Post(":id/send") @HttpCode(200) send(@Param("id") id:string,@Req() r:AuthedRequest){ return this.invoices.send(r.auth!,id,r.ip); }
  @Post(":id/payments") @HttpCode(200) payment(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){ return this.invoices.payment(r.auth!,id,b,r.ip); }
  @Post(":id/cancel") @HttpCode(200) cancel(@Param("id") id:string,@Body() b:unknown,@Req() r:AuthedRequest){ return this.invoices.cancel(r.auth!,id,b,r.ip); }
}
