import type { Content } from "./comms-render";

type Pair = { ar: Content; en: Content };
const c = (subject: string, body: string): Content => ({ subject, preview: "", body });
const cta = (label: string) => `[[${label}|{{dashboard_url}}]]`;
const mk = (arS: string, arB: string, enS: string, enB: string): Pair => ({
  ar: c(arS, `# ${arS}\n\nمرحبًا {{customer_name}}،\n\n${arB}\n\n${cta("افتح لوحة التحكم")}`),
  en: c(enS, `# ${enS}\n\nHello {{customer_name}},\n\n${enB}\n\n${cta("Open your dashboard")}`),
});

/** Service lifecycle emails. Each is sent only when the matching event exists in the database. */
export const AUTOMATIONS = {
  welcome: mk("أهلًا بك في OTPProvider", "تم إنشاء حسابك وتأكيد بريدك. ابدأ بإنشاء مشروع، ثم جرّب الإرسال في الوضع التجريبي المجاني.", "Welcome to OTPProvider", "Your account is created and your email is verified. Create a project, then try sending in the free test mode."),
  account_activated: mk("تم تفعيل حسابك", "تمت مراجعة حسابك والموافقة عليه. خدمة رموز التحقق بالإيميل والواتساب متاحة لك الآن بعد شحن الرصيد.", "Your account is activated", "Your account has been reviewed and approved. Email and WhatsApp verification codes are available once your wallet has balance."),
  api_ready: mk("ربط الـ API جاهز", "تم إنشاء أول مفتاح إنتاج. احفظه في مكان آمن ولا تشاركه.", "Your API integration is ready", "Your first live API key was created. Keep it private and store it safely."),
  first_delivery: mk("أول رمز تحقق وصل بنجاح", "تم تأكيد وصول أول رسالة {{service_name}} من حسابك.", "Your first successful OTP delivery", "Your first {{service_name}} message was confirmed as delivered."),
  deposit_received: mk("تم استلام الإيداع", "تم تأكيد إيداع جديد وإضافته إلى رصيدك. التفاصيل في صفحة المحفظة.", "Deposit received", "A new deposit was confirmed and added to your balance. See your wallet for details."),
  invoice_generated: mk("فاتورة جديدة", "تم إصدار فاتورة جديدة لحسابك.", "A new invoice is ready", "A new invoice was issued for your account."),
  low_balance: mk("رصيدك أوشك على النفاد", "رصيدك المتاح منخفض. اشحن المحفظة حتى لا يتوقف الإرسال.", "Your balance is running low", "Your available balance is low. Top up your wallet to avoid interrupted sending."),
  send_failures: mk("فشل في إرسال بعض الرسائل", "تعذّر إرسال رسالة أو أكثر من رسائل التحقق خلال اليوم. لم يُخصم ثمن الرسائل الفاشلة. راجع لوحة التحكم.", "Some messages failed to send", "One or more verification messages could not be sent today. Failed messages are not charged. Check your dashboard."),
  service_suspended: mk("تم إيقاف الخدمة مؤقتًا", "تم إيقاف حسابك مؤقتًا. راسل الدعم لمعرفة السبب: {{support_email}}", "Service temporarily suspended", "Your account has been temporarily suspended. Contact support for details: {{support_email}}"),
  service_restored: mk("تم استعادة الخدمة", "عاد حسابك للعمل. شكرًا لصبرك.", "Service restored", "Your account is active again. Thank you for your patience."),
} satisfies Record<string, Pair>;
export type AutomationKey = keyof typeof AUTOMATIONS;

export type Occasion = { key: string; calendar: "gregorian" | "hijri" | "manual"; month?: number; day?: number; ar: Content; en: Content };
const o = (key: string, calendar: Occasion["calendar"], month: number | undefined, day: number | undefined, p: Pair): Occasion => ({ key, calendar, month, day, ...p });
const greet = (key: string, cal: Occasion["calendar"], m: number | undefined, d: number | undefined, arS: string, arB: string, enS: string, enB: string) => o(key, cal, m, d, mk(arS, arB, enS, enB));

/** Ready-made occasion templates. Hijri dates are estimates that staff confirm before scheduling. */
export const OCCASIONS: Occasion[] = [
  greet("ramadan", "hijri", 9, 1, "رمضان كريم", "كل عام وأنتم بخير. نتمنى لكم شهرًا مباركًا.", "Ramadan Kareem", "Wishing you and your team a blessed month."),
  greet("ramadan_offer", "hijri", 9, 5, "عرض رمضان", "اكتب هنا تفاصيل العرض ومدته وشروطه.", "Ramadan offer", "Describe the offer, its dates and terms here."),
  greet("last_ten", "hijri", 9, 20, "العشر الأواخر", "تقبل الله منا ومنكم صالح الأعمال.", "The last ten nights of Ramadan", "Warm wishes for the last ten nights."),
  greet("eid_fitr", "hijri", 10, 1, "عيد فطر مبارك", "تقبل الله طاعتكم، وعيدكم مبارك.", "Eid Mubarak", "Happy Eid al-Fitr from all of us."),
  greet("eid_adha", "hijri", 12, 10, "عيد أضحى مبارك", "كل عام وأنتم بخير.", "Eid al-Adha Mubarak", "Happy Eid al-Adha from all of us."),
  greet("hijri_new_year", "hijri", 1, 1, "عام هجري سعيد", "نتمنى لكم عامًا مليئًا بالخير.", "Happy Islamic New Year", "Wishing you a good year ahead."),
  greet("mawlid", "hijri", 3, 12, "ذكرى المولد النبوي", "كل عام وأنتم بخير.", "Mawlid greetings", "Warm wishes on this occasion."),
  greet("new_year", "gregorian", 1, 1, "سنة جديدة سعيدة", "شكرًا لثقتكم، ونتمنى لكم عامًا ناجحًا.", "Happy New Year", "Thank you for your trust. We wish you a successful year."),
  greet("womens_day", "gregorian", 3, 8, "اليوم العالمي للمرأة", "تحية تقدير لكل النساء في فرقكم.", "International Women's Day", "Celebrating the women in your teams."),
  greet("telecom_day", "gregorian", 5, 17, "اليوم العالمي للاتصالات", "نحتفل بكل ما يقرّب الناس من بعضهم.", "World Telecommunication Day", "Celebrating what keeps people connected."),
  greet("black_friday", "manual", 11, 27, "عرض الجمعة البيضاء", "اكتب هنا تفاصيل العرض ومدته وشروطه.", "Black Friday offer", "Describe the offer, its dates and terms here."),
  greet("cyber_monday", "manual", 11, 30, "عرض الإثنين الإلكتروني", "اكتب هنا تفاصيل العرض ومدته وشروطه.", "Cyber Monday offer", "Describe the offer, its dates and terms here."),
  greet("appreciation", "gregorian", 12, 20, "شكرًا لأنكم معنا", "نقدّر ثقتكم بنا طوال العام.", "Thank you for being with us", "We appreciate your trust all year."),
  greet("launch", "manual", undefined, undefined, "خدمة جديدة", "اكتب هنا ما الجديد وكيف يستفيد منه العميل.", "Something new", "Describe what is new and how it helps."),
  greet("maintenance", "manual", undefined, undefined, "صيانة مجدولة", "اكتب موعد الصيانة ومدتها المتوقعة والخدمات المتأثرة.", "Scheduled maintenance", "State the time window, expected duration and affected services."),
  greet("restored", "manual", undefined, undefined, "عادت الخدمة", "انتهت المشكلة وعادت الخدمة للعمل بشكل طبيعي.", "Service restored", "The issue is resolved and the service is operating normally."),
  greet("security", "manual", undefined, undefined, "تنبيه أمني", "اكتب التنبيه والخطوة المطلوبة من العميل.", "Security announcement", "Describe the notice and any action the customer should take."),
];

/** Gregorian date of a Hijri (Umm al-Qura) month/day on or after `from`, shifted by the staff's moon-sighting adjustment. */
export function nextHijri(month: number, day: number, from: Date, adjustDays = 0): Date {
  const f = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "numeric", timeZone: "UTC" });
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 9);
  for (let i = -3; i < 400; i++) {
    const base = new Date(start + i * 86_400_000);
    const parts = f.formatToParts(base);
    if (Number(parts.find((p) => p.type === "month")?.value) === month && Number(parts.find((p) => p.type === "day")?.value) === day) {
      const shifted = new Date(base.getTime() + adjustDays * 86_400_000);
      if (shifted.getTime() >= start) return shifted;
    }
  }
  throw new Error("hijri_date_not_found");
}
export function nextOccurrence(oc: Pick<Occasion, "calendar" | "month" | "day">, from: Date, adjustDays = 0): Date | null {
  if (!oc.month || !oc.day) return null;
  if (oc.calendar === "hijri") return nextHijri(oc.month, oc.day, from, adjustDays);
  const d = new Date(Date.UTC(from.getUTCFullYear(), oc.month - 1, oc.day, 9));
  if (d.getTime() < from.getTime()) d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
}
