import type { BrandingValues } from "./branding-rules";

type Queryable = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

/**
 * Branding that may appear in messages for one project. The project comes from the authenticated API key and the
 * organization is derived from it in SQL, so a request can never choose whose branding is used.
 */
export async function approvedBrandingForProject(q: Queryable, projectId: string): Promise<BrandingValues | null> {
  try {
    const r = await q.query(
      `SELECT b.approved FROM projects p JOIN customer_branding b ON b.organization_id=p.organization_id
       WHERE p.id=$1::uuid AND b.verification_status<>'suspended' AND b.approved IS NOT NULL`, [projectId]);
    const a = r.rows[0]?.approved as Partial<BrandingValues> | undefined;
    if (!a?.companyName) return null;
    return { companyName: a.companyName, logoUrl: a.logoUrl ?? null, supportEmail: a.supportEmail ?? null, websiteUrl: a.websiteUrl ?? null };
  } catch (error) {
    // Code deployed before migration 0027: send with the fallback name instead of failing the OTP.
    if ((error as { code?: string }).code === "42P01") return null;
    throw error;
  }
}
