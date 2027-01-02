import { Module } from "@nestjs/common";
import { AuthController } from "./auth/auth.controller";
import { AuthGuard } from "./auth/auth.guard";
import { AuthService } from "./auth/auth.service";
import { MfaService } from "./auth/mfa.service";
import { ConsoleMailer, DisabledMailer, Mailer, ResendMailer } from "./auth/mailer";
import { loadConfig } from "./config";
import { ApiKeyGuard } from "./otp/api-key.guard";
import { OtpController } from "./otp/otp.controller";
import { OtpService } from "./otp/otp.service";
import { LiveOtpDeliveryService } from "./otp/live-otp-delivery.service";
import { ResendWebhookController } from "./otp/resend-webhook.controller";
import { DeveloperController, WalletController } from "./wallet/wallet.controller";
import { WalletService } from "./wallet/wallet.service";
import { ProjectsController } from "./projects/projects.controller";
import { ProjectsService } from "./projects/projects.service";
import { AdminController } from "./admin/admin.controller";
import { AdminService } from "./admin/admin.service";
import { InternalController } from "./internal.controller";
import { CatalogController, PublicController, SupportCatalogController } from "./admin/catalog.controller";
import { CatalogService } from "./admin/catalog.service";
import { CustomerTicketsController, SupportTicketsController } from "./tickets/tickets.controller";
import { AdminTicketsController } from "./tickets/admin-tickets.controller";
import { TicketsService } from "./tickets/tickets.service";
import { SchedulerService } from "./scheduler.service";
import { WebhooksController } from "./webhooks/webhooks.controller";
import { WebhooksService } from "./webhooks/webhooks.service";
import { AdminStatsController, ConsoleStatsController } from "./stats/stats.controller";
import { StatsService } from "./stats/stats.service";
import { SupportDepositsController } from "./wallet/wallet.controller";
import { SupportDepositsService } from "./wallet/support-deposits.service";
import { WhatsAppAdminController } from "./whatsapp-admin/wa-admin.controller";
import { WhatsAppAdminService } from "./whatsapp-admin/wa-admin.service";
import { AdminTranslationController, PreferencesController, SupportTranslationController } from "./translation/translation.controller";
import { PreferencesService } from "./translation/preferences.service";
import { TranslationService } from "./translation/translation.service";
import { DbService } from "./db.service";
import { HealthController } from "./health.controller";
import { NotificationsController } from "./notifications/notifications.controller";
import { NotificationsService } from "./notifications/notifications.service";
import { DashboardController } from "./dashboard/dashboard.controller";
import { DashboardService } from "./dashboard/dashboard.service";
import { SystemMapController } from "./dashboard/system-map.controller";
import { SystemMapService } from "./dashboard/system-map.service";
import { CustomerVerificationController } from "./verification/customer-verification.controller";
import { CustomerVerificationService } from "./verification/customer-verification.service";
import { CONFIG } from "./tokens";
import { InvoiceController } from "./admin/invoice.controller";
import { InvoiceService } from "./admin/invoice.service";
import { CustomerOtpTemplatesController, AdminOtpTemplatesController } from "./otp/otp-templates.controller";
import { OtpTemplatesService } from "./otp/otp-templates.service";
import { WorkforceBridgeController, WorkforceBridgeCallbackController } from "./workforce-bridge/workforce-bridge.controller";
import { WorkforceBridgeService } from "./workforce-bridge/workforce-bridge.service";
import { StaffManagementController } from "./admin/staff-management.controller";
import { StaffManagementService } from "./admin/staff-management.service";

import { AdminBrandingController, CustomerBrandingController } from "./branding/branding.controller";
import { BrandingService } from "./branding/branding.service";

import { AdminCommsController, CustomerEmailPreferencesController, PublicEmailController } from "./comms/comms.controller";
import { CommsService } from "./comms/comms.service";
import { CommsWorkerService } from "./comms/comms-worker.service";
import { CommsPreferencesService } from "./comms/comms-preferences.service";

@Module({
  controllers: [HealthController, AuthController, ProjectsController, OtpController, ResendWebhookController, WalletController, DeveloperController, AdminController, CatalogController, PublicController, InternalController, CustomerTicketsController, SupportTicketsController, AdminTicketsController, WebhooksController, ConsoleStatsController, AdminStatsController, SupportTranslationController, AdminTranslationController, PreferencesController, SupportDepositsController, WhatsAppAdminController, SupportCatalogController, DashboardController, CustomerVerificationController, NotificationsController, SystemMapController, InvoiceController, CustomerOtpTemplatesController, AdminOtpTemplatesController, WorkforceBridgeController, WorkforceBridgeCallbackController, StaffManagementController, CustomerBrandingController, AdminBrandingController, AdminCommsController, CustomerEmailPreferencesController, PublicEmailController],
  providers: [
    DbService, AuthService, MfaService, AuthGuard, ProjectsService, OtpService, LiveOtpDeliveryService, ApiKeyGuard, WalletService, AdminService, CatalogService, TicketsService, SchedulerService, WebhooksService, StatsService, TranslationService, PreferencesService, SupportDepositsService, WhatsAppAdminService, DashboardService, CustomerVerificationService, NotificationsService, SystemMapService, InvoiceService, OtpTemplatesService, WorkforceBridgeService, StaffManagementService, BrandingService, CommsService, CommsWorkerService, CommsPreferencesService,
    { provide: CONFIG, useFactory: () => loadConfig(process.env) },
    { provide: Mailer, useFactory: () => (process.env.RESEND_API_KEY && process.env.EMAIL_FROM ? new ResendMailer(process.env.RESEND_API_KEY, process.env.EMAIL_FROM) : process.env.NODE_ENV === "production" ? new DisabledMailer() : new ConsoleMailer()) },
  ],
})
export class AppModule {}
