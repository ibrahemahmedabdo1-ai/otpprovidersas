/**
 * What the AI may answer on its own. Deliberately narrow: a question goes to a person unless it is clearly
 * a general product question and mentions nothing about money, accounts, delivery problems or complaints.
 */
export type Lang = "ar" | "en" | "ru" | "es" | "de" | "zh";

const SENSITIVE: RegExp[] = [
  // money
  /refund|charg|wallet|balance|deposit|top[- ]?up|payment|\bpaid\b|\bpay\b|invoice|billing|money|coupon|transfer|credit/i,
  /رصيد|محفظ|دفع|دفعت|شحن|شحنت|فلوس|مبلغ|فاتور|استرجاع|استرداد|خصم|اتخصم|تحويل|حولت|كوبون/,
  /возврат|оплат|баланс|кошел|сч[её]т|списа|деньг|пополн|reembolso|saldo|pago|pagu|factura|cobr|recarga|dinero|erstattung|zahl|guthaben|rechnung|geld|abgebucht|退款|付款|支付|余额|钱包|充值|发票|扣费/i,
  // account, security, complaints, problems with a real request
  /password|hack|stolen|fraud|abuse|spam|phishing|delete|close (my )?account|suspend|block|lock|complain|lawyer|legal|police|urgent|not (working|arriv|receiv|deliver)|didn'?t|fail|error|broken|bug|human|agent|manager/i,
  /كلمة (السر|المرور)|الباسورد|اختراق|سرق|احتيال|نصب|حذف|اقفل|إيقاف|ايقاف|محظور|شكو|محامي|قانوني|عاجل|مش (شغال|بيوصل|واصل)|لم (يصل|يعمل)|ما وصل|مشكل|خطأ|غلط|فشل|موظف|مدير|إنسان|انسان/,
  /пароль|взлом|мошен|удалит|жалоб|ошибк|не (работает|приход|пришел)|contraseña|hacke|estafa|elimin|queja|error|no (funciona|llega|recib)|passwort|gehackt|betrug|lösch|beschwerde|fehler|funktioniert nicht|nicht (an|erhalten)|密码|被盗|诈骗|删除|投诉|错误|失败|收不到|人工/i,
];

const GENERAL: RegExp[] = [
  /\bapi\b|integrat|document|\bdocs?\b|sdk|webhook|sandbox|test mode|get(ting)? started|how (do|can|to)|sign ?up|register|whatsapp|e-?mail|channel|language|countr|support(ed)?/i,
  /ربط|دمج|توثيق|شرح|ازاي|إزاي|كيف|ابدأ|أبدأ|التسجيل|اسجل|أسجل|تجريب|واتساب|ايميل|إيميل|البريد|قنوات|لغات|دول|هل (تدعم|بتدعم|يمكن)/,
  /как|интеграц|документац|регистр|песочниц|cómo|como |integra|documentac|registr|wie |integrier|dokumentation|anmeld|如何|怎么|接入|集成|文档|注册|支持/i,
];

export const isGeneralQuestion = (customerText: string): boolean =>
  !SENSITIVE.some((r) => r.test(customerText)) && GENERAL.some((r) => r.test(customerText));

/** A generated answer is sent only if it states no money, no outcome and links nowhere but our own site. */
export function isSafeToSend(draft: string): boolean {
  if (draft.length > 1500) return false;
  if (/[$€£¥₽]|\b(usd|eur|egp|sar|aed|rub)\b|جنيه|ريال|درهم|دولار/i.test(draft)) return false;
  if (/refund|credited|compensat|we (have )?(fixed|activated|enabled|added|sent|delivered)|has been (delivered|added|activated|refunded)|استرجاع|تعويض|تم (إضافة|اضافة|تفعيل|الإرسال|التوصيل|الحل)|возвра|reembols|erstatt|退款|赔偿/i.test(draft)) return false;
  return (draft.match(/https?:\/\/[^\s)>\]]+/gi) ?? []).every((url) => /^https:\/\/([a-z0-9-]+\.)*otpprovider\.com(\/|$)/i.test(url));
}

export const DISCLOSURE: Record<Lang, (name: string) => string> = {
  ar: (n) => `— ${n}، مساعد ذكاء اصطناعي في OTPProvider. لو محتاج موظف من الفريق اكتب "موظف".`,
  en: (n) => `— ${n}, an AI assistant at OTPProvider. Reply "human" to reach a team member.`,
  ru: (n) => `— ${n}, ИИ-помощник OTPProvider. Напишите «human», чтобы связаться с сотрудником.`,
  es: (n) => `— ${n}, asistente de IA de OTPProvider. Escribe "human" para hablar con una persona.`,
  de: (n) => `— ${n}, KI-Assistent von OTPProvider. Antworte "human", um eine Person zu erreichen.`,
  zh: (n) => `— ${n}，OTPProvider 的 AI 助手。回复"人工"可联系团队成员。`,
};

export const HANDOFF: Record<Lang, string> = {
  ar: "استلمنا رسالتك وحولناها لفريق الدعم. هيرد عليك هنا موظف من الفريق. من فضلك متبعتش أي أكواد تحقق أو كلمات سر.",
  en: "We received your message and passed it to our support team. A team member will reply here. Please do not send verification codes or passwords.",
  ru: "Мы получили ваше сообщение и передали его команде поддержки. Сотрудник ответит здесь. Не присылайте коды и пароли.",
  es: "Recibimos tu mensaje y lo pasamos al equipo de soporte. Una persona responderá aquí. No envíes códigos ni contraseñas.",
  de: "Wir haben Ihre Nachricht erhalten und an das Support-Team weitergegeben. Jemand aus dem Team antwortet hier. Bitte senden Sie keine Codes oder Passwörter.",
  zh: "我们已收到您的消息并转交客服团队，团队成员将在此回复。请勿发送验证码或密码。",
};
