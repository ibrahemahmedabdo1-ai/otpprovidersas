import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { AuthService, type AuthContext } from "./auth.service";

export const SESSION_COOKIE = "otp_session";
const ALLOW_PENDING_MFA = "allowPendingMfa";
/** Marks the few routes a password-only (customer with MFA pending) session may reach: MFA setup/verify, whoami, logout. */
export const AllowPendingMfa = () => SetMetadata(ALLOW_PENDING_MFA, true);
export interface AuthedRequest extends Request { auth?: AuthContext }

export function extractToken(req: Request): string | null {
  const h = req.header("authorization");
  if (h && /^Bearer /i.test(h)) return h.slice(7).trim();
  const cookies = req.header("cookie");
  if (!cookies) return null;
  for (const part of cookies.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** Authorization is enforced here on the server; nothing the client sends about its role is trusted. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = extractToken(req);
    const a = token ? await this.auth.authenticate(token) : null;
    if (!a) throw new UnauthorizedException({ error: "unauthenticated" });
    const allowPending = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_MFA, [ctx.getHandler(), ctx.getClass()]) === true;
    if (a.mfaPending && !allowPending) throw new ForbiddenException({ error: "mfa_required" });
    // Express matches routes case-insensitively, so the permission check must too: "/V1/Admin/..." reaches the same handler.
    const routePath: string = (String(req.path ?? req.url ?? "").split("?")[0] ?? "").toLowerCase();
    const method = req.method.toUpperCase();
    if (routePath.startsWith("/v1/admin/")) {
      const permission = routePath.startsWith("/v1/admin/staff") ? "staff.manage"
        : routePath.startsWith("/v1/admin/communications") ? "communications.manage"
        : routePath.startsWith("/v1/admin/deposits") ? "deposits.manage"
        : routePath.startsWith("/v1/admin/invoices") ? "invoices.read"
        : routePath.startsWith("/v1/admin/otp-templates") ? "otp_templates.manage"
        : routePath.startsWith("/v1/admin/workforce-bridge") ? "workforce_bridge.manage"
        : routePath.startsWith("/v1/admin/customers") ? (method === "GET" ? "customers.read" : "customers.manage")
        : routePath.startsWith("/v1/admin/users") ? (method === "GET" ? "users.read" : "users.manage")
        : routePath.startsWith("/v1/admin/organizations") || routePath.startsWith("/v1/admin/branding") ? "organizations.manage"
        : routePath.startsWith("/v1/admin/prices") || routePath.startsWith("/v1/admin/packages") || routePath.startsWith("/v1/admin/coupons") ? "pricing.manage"
        : routePath.startsWith("/v1/admin/providers") ? "providers.manage"
        : routePath.startsWith("/v1/admin/whatsapp") ? "whatsapp.manage"
        : routePath.startsWith("/v1/admin/routing") || routePath.includes("/routing") ? "routing.manage"
        : routePath.startsWith("/v1/admin/system-map") ? "system_map.read"
        : routePath.startsWith("/v1/admin/tickets") ? "tickets.manage"
        : routePath.startsWith("/v1/admin/webhooks") || routePath.startsWith("/v1/admin/webhook-deliveries") ? "webhooks.manage"
        : routePath.startsWith("/v1/admin/company") ? "company.manage"
        : routePath.startsWith("/v1/admin/audit") ? "audit.read"
        : routePath.startsWith("/v1/admin/reconciliation") ? "reconciliation.read"
        : routePath.startsWith("/v1/admin/approvals") ? "approvals.manage" : "admin.access";
      if (a.role !== "super_admin" && (a.permissions ? !a.permissions.includes(permission) : !(a.roles ?? [a.role]).includes("admin_staff"))) throw new ForbiddenException({ error: "forbidden" });
    } else if (routePath.startsWith("/v1/support/")) {
      const permission = routePath.startsWith("/v1/support/tickets") ? "support.tickets.manage"
        : routePath.startsWith("/v1/support/deposits") ? "support.deposits.read"
        : routePath.startsWith("/v1/support/translation") ? "support.translation.manage"
        : routePath.startsWith("/v1/support/packages") ? "support.packages.read" : "support.access";
      if (a.role !== "super_admin" && (a.permissions ? !a.permissions.includes(permission) : !(a.roles ?? [a.role]).includes("support_staff"))) throw new ForbiddenException({ error: "forbidden" });
    }
    req.auth = a;
    return true;
  }
}
