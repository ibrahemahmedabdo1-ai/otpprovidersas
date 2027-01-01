import { isIP } from "node:net";
export function cleanIp(ip: string | undefined): string | null {
  const v = (ip ?? "").replace(/^::ffff:/, "");
  return isIP(v) ? v : null;
}

/**
 * On Vercel the function's socket is local (127.0.0.1), so Express' req.ip is the same for every visitor: rate limits
 * became shared by everyone and audit rows recorded no address. The platform overwrites these headers itself.
 */
export function platformIp(headers: Record<string, string | string[] | undefined>, onVercel: boolean): string | null {
  if (!onVercel) return null;
  for (const name of ["x-real-ip", "x-vercel-forwarded-for"]) {
    const raw = headers[name];
    const ip = cleanIp(String(Array.isArray(raw) ? raw[0] : raw ?? "").split(",")[0]?.trim());
    if (ip) return ip;
  }
  return null;
}
