import { BadRequestException, Controller, HttpCode, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { LiveOtpDeliveryService } from "./live-otp-delivery.service";
import { TicketsService } from "../tickets/tickets.service";
import { CommsWorkerService } from "../comms/comms-worker.service";

type RawBodyRequest = Request & { rawBody?: Buffer };

/** Resend delivery receipts. The service verifies the Svix signature against the exact raw request bytes. */
@Controller("v1/webhooks/resend")
export class ResendWebhookController {
  constructor(private readonly live: LiveOtpDeliveryService, private readonly tickets: TicketsService, private readonly comms: CommsWorkerService) {}

  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest) {
    const headers = {
      "svix-id": req.header("svix-id") ?? undefined,
      "svix-timestamp": req.header("svix-timestamp") ?? undefined,
      "svix-signature": req.header("svix-signature") ?? undefined,
    };
    if (!req.rawBody) throw new BadRequestException({ error: "raw_body_unavailable" });
    const result = await this.live.handleResendWebhook(req.rawBody, headers);
    // The shared webhook signature is verified by the live delivery service before this event is trusted.
    const event = JSON.parse(req.rawBody.toString("utf8")) as { type?: string; data?: { email_id?: string; bounce?: { type?: string } } };
    const svixId = typeof req.headers["svix-id"] === "string" ? req.headers["svix-id"] : undefined;
    if (event.type === "email.received" || event.type === "inbox.email.received") return this.tickets.handleInboundResendEvent(event, svixId);
    if (event.type?.startsWith("email.") && event.data?.email_id && svixId) {
      await this.comms.handleEvent({ id: svixId, type: event.type, messageId: event.data.email_id, bounceType: event.data.bounce?.type });
    }
    const support = await this.tickets.handleOutboundResendEvent(event);
    return { ...result, support };
  }
}
