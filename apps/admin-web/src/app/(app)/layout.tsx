"use client";
import type { ReactNode } from "react";
import { Shell } from "../../components/Shell";
import { useApp } from "../../components/Providers";

export default function Layout({ children }: { children: ReactNode }) {
  const { user } = useApp();
  const nav: [string, string][] = [["/", "nav.commandCenter"], ["/deposits", "nav.deposits"], ["/invoices", "nav.invoices"], ["/otp-templates", "nav.otpTemplates"], ["/branding", "nav.branding"], ["/communications", "nav.communications"], ["/workforce-bridge", "nav.workforceBridge"], ["/customers", "nav.customers"], ["/users", "nav.users"], ["/organizations", "nav.organizations"], ["/pricing", "nav.pricing"], ["/providers", "nav.providers"], ["/whatsapp", "nav.whatsapp"], ["/routing", "nav.routing"], ["/system-map", "nav.systemMap"], ["/tickets", "nav.tickets"], ["/webhooks", "nav.webhooks"], ["/company", "nav.company"], ["/audit", "nav.audit"], ["/reconciliation", "nav.reconciliation"]];
  if (user?.role === "super_admin") nav.push(["/approvals", "nav.approvals"], ["/staff", "nav.staff"]);
  return <Shell nav={nav}>{children}</Shell>;
}
