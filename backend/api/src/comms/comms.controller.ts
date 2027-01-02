import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard, type AuthedRequest } from "../auth/auth.guard";
import { CommsService } from "./comms.service";
import { CommsPreferencesService } from "./comms-preferences.service";

@Controller("v1/admin/communications")
@UseGuards(AuthGuard)
export class AdminCommsController {
  constructor(private readonly s: CommsService) {}
  @Get() dashboard(@Req() r: AuthedRequest) { return this.s.dashboard(r.auth!); }
  @Get("campaigns") list(@Req() r: AuthedRequest) { return this.s.list(r.auth!); }
  @Post("campaigns") @HttpCode(201) create(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.create(r.auth!, b, r.ip); }
  @Get("campaigns/:id") report(@Req() r: AuthedRequest, @Param("id") id: string) { return this.s.report(r.auth!, id); }
  @Post("campaigns/:id") @HttpCode(200) update(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.s.update(r.auth!, id, b, r.ip); }
  @Post("campaigns/:id/action") @HttpCode(200) act(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.s.act(r.auth!, id, b, r.ip); }
  @Post("audience") @HttpCode(200) audience(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.audience(r.auth!, b); }
  @Post("preview") @HttpCode(200) preview(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.preview(r.auth!, b); }
  @Post("test") @HttpCode(200) test(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.test(r.auth!, b, r.ip); }
  @Get("templates") templates(@Req() r: AuthedRequest) { return this.s.templates(r.auth!); }
  @Post("templates") @HttpCode(200) saveTemplate(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.saveTemplate(r.auth!, b, r.ip); }
  @Get("segments") segments(@Req() r: AuthedRequest) { return this.s.segments(r.auth!); }
  @Post("segments") @HttpCode(200) saveSegment(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.saveSegment(r.auth!, b, r.ip); }
  @Get("automations") automations(@Req() r: AuthedRequest) { return this.s.automations(r.auth!); }
  @Post("automations/:key") @HttpCode(200) setAutomation(@Req() r: AuthedRequest, @Param("key") key: string, @Body() b: unknown) { return this.s.setAutomation(r.auth!, key, b, r.ip); }
  @Post("settings") @HttpCode(200) settings(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.saveSettings(r.auth!, b, r.ip); }
  @Get("calendar") calendar(@Req() r: AuthedRequest) { return this.s.calendar(r.auth!); }
  @Get("consents") consents(@Req() r: AuthedRequest) { return this.s.consents(r.auth!); }
  @Get("suppressions") suppressions(@Req() r: AuthedRequest) { return this.s.suppressions(r.auth!); }
  @Post("suppressions") @HttpCode(200) suppress(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.suppress(r.auth!, b, r.ip); }
  @Get("history") history(@Req() r: AuthedRequest) { return this.s.history(r.auth!); }
}

@Controller("v1/console/email-preferences")
@UseGuards(AuthGuard)
export class CustomerEmailPreferencesController {
  constructor(private readonly s: CommsPreferencesService) {}
  @Get() get(@Req() r: AuthedRequest) { return this.s.get(r.auth!); }
  @Post() @HttpCode(200) save(@Req() r: AuthedRequest, @Body() b: unknown) { return this.s.save(r.auth!, b, r.ip); }
}

/** No login: possession of the 256-bit token from the recipient's own email is the authorisation. */
@Controller("v1/public/email")
export class PublicEmailController {
  constructor(private readonly s: CommsPreferencesService) {}
  @Get("state/:token") state(@Param("token") t: string) { return this.s.publicState(t); }
  @Post("unsubscribe/:token") @HttpCode(200) unsubscribe(@Param("token") t: string, @Req() r: AuthedRequest) { return this.s.unsubscribe(t, r.ip); }
  @Post("confirm/:token") @HttpCode(200) confirm(@Param("token") t: string, @Req() r: AuthedRequest) { return this.s.confirm(t, r.ip); }
}
