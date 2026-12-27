/** Multi-role staff receive the union of their assigned panels. */
export type Panel = "console" | "admin" | "support";
const PANELS: Record<string, readonly Panel[]> = { customer: ["console"], admin_staff: ["admin"], support_staff: ["support"], super_admin: ["console", "admin", "support"] };
export const panelsFor = (role: string, roles: readonly string[] = []): readonly Panel[] => [...new Set((roles.length ? roles : [role]).flatMap((key) => PANELS[key] ?? []))];
export const canOpenPanel = (role: string, target: unknown, roles: readonly string[] = []): target is Panel => typeof target === "string" && (panelsFor(role, roles) as readonly string[]).includes(target);

export const hasRole = (role: string, roles: readonly string[] | undefined, wanted: string): boolean => (roles?.length ? roles : [role]).includes(wanted);
