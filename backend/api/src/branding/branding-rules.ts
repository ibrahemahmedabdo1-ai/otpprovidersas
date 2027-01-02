/** Validation and impersonation screening for customer-supplied company branding. Pure functions, no I/O. */
export const FALLBACK_COMPANY_NAME = "OTPProvider";

export type BrandingValues = { companyName: string; logoUrl: string | null; supportEmail: string | null; websiteUrl: string | null };
type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

// Control characters, zero-width characters and bidirectional overrides can disguise what a name says.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/;

export function checkCompanyName(raw: unknown): Checked<string> {
  if (typeof raw !== "string") return { ok: false, error: "Company name is required" };
  if (INVISIBLE.test(raw)) return { ok: false, error: "Contains hidden or control characters" };
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (INVISIBLE.test(name)) return { ok: false, error: "Contains hidden or control characters" };
  if (name.length < 2 || name.length > 60) return { ok: false, error: "Must be 2-60 characters" };
  if (!/^[\p{L}\p{M}\p{N} .,'’&()+\-]+$/u.test(name)) return { ok: false, error: "Only letters, numbers, spaces and . , ' & ( ) + -" };
  if (!/\p{L}/u.test(name)) return { ok: false, error: "Must contain at least one letter" };
  // A name must not be able to pose as a link, a phone number or a second code.
  if (/[\p{L}\p{N}]\.(com|net|org|io|co|me|app|xyz|info|link|top|ly|sa|ae|eg)\b/iu.test(name)) return { ok: false, error: "Links and domains are not allowed in the name" };
  if (/\p{N}{4,}/u.test(name)) return { ok: false, error: "Long numbers are not allowed in the name" };
  return { ok: true, value: name };
}

export function checkHttpsUrl(raw: unknown, max: number): Checked<string | null> {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  if (typeof raw !== "string" || raw.length > max || INVISIBLE.test(raw.trim())) return { ok: false, error: "Enter a valid https:// address" };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: "Enter a valid https:// address" }; }
  const host = url.hostname.toLowerCase();
  const ipLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
  if (url.protocol !== "https:" || url.username || url.password || ipLiteral || !host.includes(".") || host.endsWith(".local"))
    return { ok: false, error: "Enter a public https:// address" };
  const value = url.toString();
  return value.length <= max ? { ok: true, value } : { ok: false, error: "Address is too long" };
}

export function checkSupportEmail(raw: unknown): Checked<string | null> {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  const v = typeof raw === "string" ? raw.trim() : "";
  if (v.length > 200 || INVISIBLE.test(v) || !/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/.test(v))
    return { ok: false, error: "Enter a valid email address" };
  return { ok: true, value: v };
}

// Long, distinctive names are matched anywhere; short or ordinary words only as a whole word.
const PROTECTED_ANYWHERE = ["paypal", "google", "gmail", "icloud", "microsoft", "amazon", "facebook", "instagram", "whatsapp", "telegram",
  "netflix", "binance", "coinbase", "mastercard", "otpprovider", "vodafone", "etisalat", "alrajhi", "stcpay", "westernunion", "snapchat", "tiktok", "linkedin"];
const PROTECTED_WORDS = ["apple", "meta", "visa", "bank", "police", "government", "gov", "support", "security", "admin", "official", "verify", "wallet",
  "orange", "uber", "noon", "careem", "fawry", "بنك", "البنك", "مصرف", "الشرطة", "الحكومة", "وزارة", "الدعم"];
// Characters commonly swapped in to imitate a Latin brand name.
const LOOKALIKE: Record<string, string> = { "0": "o", "1": "l", "3": "e", "5": "s", "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "у": "y", "і": "i", "ѕ": "s", "ԁ": "d", "ɡ": "g", "ο": "o", "α": "a", "ρ": "p" };

export const comparableName = (name: string): string =>
  Array.from(name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")).map((c) => LOOKALIKE[c] ?? c).join("").replace(/[^\p{L}\p{N}]/gu, "");

/** Reasons a person should look at this name before it appears in messages. Empty means nothing stood out. */
export function screenCompanyName(name: string): string[] {
  const reasons = new Set<string>();
  const joined = comparableName(name);
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(comparableName);
  for (const brand of PROTECTED_ANYWHERE) if (joined.includes(brand)) reasons.add(`protected_name:${brand}`);
  for (const word of PROTECTED_WORDS) if (words.includes(comparableName(word))) reasons.add(`sensitive_word:${word}`);
  for (const word of name.split(/[^\p{L}\p{N}]+/u)) {
    const scripts = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u].filter((s) => s.test(word)).length;
    if (scripts > 1) reasons.add("mixed_alphabets");
  }
  return [...reasons];
}

/** Optional name of the person receiving the code, supplied with an authenticated API send. Never allows links or digits. */
export function cleanCustomerName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (name.length > 60 || INVISIBLE.test(name) || !/^[\p{L}\p{M} '’\-]*$/u.test(name)) return "";
  return name;
}
