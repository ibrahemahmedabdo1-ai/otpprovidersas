/** Call to the AI Workforce drafting endpoint. Ticket text is redacted before it leaves the platform. */
export type DraftMessage = { speaker: "customer" | "support"; body: string };
export type AiPurpose = "reply" | "triage" | "payment" | "delivery";
export type AiDraft = { draft: string; language: string; employee: { name: string; role: string }; model: string | null; purpose?: AiPurpose; priority?: string };
export class AiDraftError extends Error {}

export const redactForAi = (value: string): string => value
  .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "[REDACTED AUTH]")
  .replace(/\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret)\s*[:=]\s*[^\s,;]+/gi, "[REDACTED CREDENTIAL]")
  .replace(/\b(?:otp|sk|pk)_(?:live|test)_[A-Za-z0-9_-]{6,}/gi, "[REDACTED CREDENTIAL]")
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED EMAIL]")
  .replace(/\b\+?\d[\d ().-]{7,}\d\b/g, "[REDACTED PHONE]")
  .replace(/\b\d{4,8}\b/g, "[REDACTED CODE]")
  .slice(0, 1600);

export async function requestAiDraft(payload: { subject: string; customerLanguage: string | null; messages: DraftMessage[]; purpose?: AiPurpose; context?: string }, env: NodeJS.ProcessEnv = process.env): Promise<AiDraft> {
  const token = env.AI_WORKFORCE_SUPPORT_TOKEN ?? "";
  const endpoint = env.AI_WORKFORCE_SUPPORT_URL ?? "https://ai-workforce-free.vercel.app/api/support-draft";
  if (!token) throw new AiDraftError("ai_draft_not_configured");
  let ok = false;
  let data: Record<string, unknown> = {};
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ ...payload, subject: redactForAi(payload.subject).slice(0, 180) }),
      signal: AbortSignal.timeout(55000),
    }) as unknown as { ok: boolean; json(): Promise<unknown> };
    ok = response.ok;
    data = await response.json().catch(() => ({})) as Record<string, unknown>;
  } catch {
    throw new AiDraftError("ai_draft_unavailable");
  }
  if (!ok) throw new AiDraftError(typeof data.error === "string" ? data.error : "ai_draft_unavailable");
  const draft = typeof data.draft === "string" ? data.draft.trim() : "";
  const employee = (data.employee && typeof data.employee === "object" ? data.employee : {}) as Record<string, unknown>;
  if (draft.length < 5 || draft.length > 5000 || data.humanReviewRequired !== true || data.execution !== "draft_only") throw new AiDraftError("invalid_ai_draft_response");
  return {
    draft,
    language: typeof data.language === "string" ? data.language : "",
    employee: {
      name: typeof employee.name === "string" ? employee.name : "OTPProvider AI Support",
      role: typeof employee.role === "string" ? employee.role : "Support",
    },
    model: typeof data.model === "string" ? data.model : null,
    // An endpoint that does not know the purpose answers with a customer reply and omits this field.
    purpose: typeof data.purpose === "string" ? data.purpose as AiPurpose : "reply",
    priority: typeof data.priority === "string" ? data.priority : undefined,
  };
}
