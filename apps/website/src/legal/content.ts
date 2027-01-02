/** Published legal text. Arabic and English are authored; other locales show the English version. */
export type LegalDoc = { title: string; updated: string; sections: { h: string; p?: string[]; ul?: string[] }[] };
export const EMAIL = "modylomy275@gmail.com";

const en: Record<"terms" | "privacy", LegalDoc> = {
  terms: {
    title: "Terms of use", updated: "Last updated: 2 January 2027",
    sections: [
      { h: "The service", p: ["OTProvider (otpprovider.com) provides APIs that send verification codes by email and by WhatsApp. We operate from Hong Kong, the United Arab Emirates and Indonesia.", "The service is for businesses and developers who are able to enter into a binding contract."] },
      { h: "Your account", p: ["You are responsible for the accuracy of your details, for keeping your password and API keys secret, for everything done with them, and for verifying your own users. Live sending requires that we verify your account first."] },
      { h: "Prices and balance", p: ["Balances are in US dollars. The price published at the time of sending applies. Funds are reserved when you send and charged only for messages with confirmed delivery."] },
      { h: "Top-ups", p: ["Top-ups are manual, including USDT. A request does not add balance; balance is added only after an administrator confirms the payment arrived. Pay only to details given to you in a support conversation inside your account."] },
      { h: "Refunds", ul: ["You may request a refund of unused paid balance within 3 business days of the top-up, less any transfer fees charged by the payment channel.", "Amounts spent on messages with confirmed delivery are not refunded.", "Promotional credit and coupons are not refundable and have no cash value.", "To dispute a charge, open a support ticket with the request ID."] },
      { h: "Acceptable use", p: ["You may not use the service for:"], ul: ["spam or unsolicited bulk messages", "phishing, fraud or impersonation", "sending codes to people who did not ask for them", "attempting to access other people's accounts or to bypass limits", "reselling the service without an agreement"] },
      { h: "Availability and WhatsApp", p: ["The service is provided as is. We cannot guarantee that every message arrives, because delivery depends on third parties. WhatsApp messages are sent through a linked device, not the official WhatsApp Business API; they may be delayed, restricted or blocked by WhatsApp at any time. Do not make WhatsApp your only verification method."] },
      { h: "Suspension and closing", p: ["We may suspend an account that breaks the acceptable use rules. You may close your account at any time."] },
      { h: "Changes", p: ["We announce material changes by email before they take effect."] },
      { h: "Governing law", p: ["These terms are governed by the laws of Hong Kong."] },
      { h: "Contact", p: [EMAIL] },
    ],
  },
  privacy: {
    title: "Privacy policy", updated: "Last updated: 2 January 2027",
    sections: [
      { h: "What we collect and why", ul: ["Name, email and password (stored hashed): your account and sign-in", "IP address and device type: security and session management", "Wallet, transactions and invoices: accounting", "The recipient's number or email (stored encrypted) and delivery status: sending and proof of delivery", "The verification code (stored hashed): checking it", "Support tickets and messages: customer service"] },
      { h: "Who processes it", p: ["We use outside providers for hosting and databases (Vercel, Neon, Railway), email delivery (Resend) and WhatsApp delivery (WhatsApp). Support messages may be processed by automated AI tools to draft replies. These providers may process data in other countries."] },
      { h: "How long we keep it", p: ["The recipient's number or email stored with a code request is deleted after 30 days. Account, financial and support records are kept while your account is open and as long as the law requires."] },
      { h: "Your rights", p: [`You may ask to see, correct, delete or export your data by writing to ${EMAIL}.`] },
    ],
  },
};

const ar: Record<"terms" | "privacy", LegalDoc> = {
  terms: {
    title: "شروط الاستخدام", updated: "آخر تحديث: 2 يناير 2027",
    sections: [
      { h: "الخدمة", p: ["يقدم OTProvider (otpprovider.com) واجهات برمجية لإرسال رموز التحقق بالبريد الإلكتروني وعبر واتساب. نعمل من هونج كونج والإمارات العربية المتحدة وإندونيسيا.", "الخدمة موجهة للشركات والمطورين القادرين على إبرام عقد ملزم."] },
      { h: "حسابك", p: ["أنت مسؤول عن صحة بياناتك، وسرية كلمة المرور ومفاتيح API، وكل ما يتم من خلالها، وعن التحقق من مستخدميك. الإرسال الفعلي يتطلب أن نوثق حسابك أولًا."] },
      { h: "الأسعار والرصيد", p: ["الأرصدة بالدولار الأمريكي. يسري السعر المعلن وقت الإرسال. يُحجز المبلغ عند الإرسال ولا يُخصم إلا عن الرسائل المؤكد تسليمها."] },
      { h: "الشحن", p: ["الشحن يدوي، ويشمل USDT. تقديم الطلب لا يضيف رصيدًا، ولا يُضاف إلا بعد أن تؤكد الإدارة وصول المبلغ. لا تحوّل إلا على البيانات التي تصلك في محادثة الدعم داخل حسابك."] },
      { h: "الاسترجاع", ul: ["يمكنك طلب استرجاع الرصيد المدفوع غير المستخدم خلال 3 أيام عمل من الشحن، بعد خصم أي رسوم تحويل تفرضها وسيلة الدفع.", "ما تم استهلاكه في رسائل مؤكدة التسليم لا يُسترد.", "الرصيد الترويجي والكوبونات لا تُسترد ولا تُحوّل إلى نقد.", "للاعتراض على خصم، افتح تذكرة دعم برقم الطلب."] },
      { h: "الاستخدام المقبول", p: ["يُمنع استخدام الخدمة في:"], ul: ["الرسائل المزعجة أو الجماعية غير المطلوبة", "التصيد والاحتيال وانتحال الشخصية", "إرسال رموز لمن لم يطلبها", "محاولة دخول حسابات الغير أو التحايل على الحدود", "إعادة بيع الخدمة دون اتفاق"] },
      { h: "التوفر وواتساب", p: ["الخدمة مقدمة كما هي. لا نضمن وصول كل رسالة، لأنها تعتمد على أطراف خارجية. رسائل واتساب تُرسل عبر جهاز مرتبط وليس عبر واجهة واتساب للأعمال الرسمية، وقد تتأخر أو تُقيَّد أو تُحظر من واتساب في أي وقت. لا تجعل واتساب وسيلة التحقق الوحيدة."] },
      { h: "الإيقاف والإغلاق", p: ["يجوز لنا إيقاف أي حساب يخالف سياسة الاستخدام المقبول. ويمكنك إغلاق حسابك في أي وقت."] },
      { h: "التعديل", p: ["نعلن عن أي تعديل جوهري بالبريد الإلكتروني قبل سريانه."] },
      { h: "القانون الحاكم", p: ["تخضع هذه الشروط لقوانين هونج كونج."] },
      { h: "التواصل", p: [EMAIL] },
    ],
  },
  privacy: {
    title: "سياسة الخصوصية", updated: "آخر تحديث: 2 يناير 2027",
    sections: [
      { h: "ما نجمعه ولماذا", ul: ["الاسم والبريد وكلمة المرور (مخزنة بشكل مجزأ): الحساب وتسجيل الدخول", "عنوان IP ونوع الجهاز: الأمان وإدارة الجلسات", "المحفظة والمعاملات والفواتير: المحاسبة", "رقم أو بريد مستلم الرمز (مشفر) وحالة التسليم: الإرسال وإثباته", "رمز التحقق (مخزن بشكل مجزأ): التحقق منه", "تذاكر الدعم ورسائلها: خدمة العملاء"] },
      { h: "من يعالج البيانات", p: ["نستعين بمزودين خارجيين للاستضافة وقواعد البيانات (Vercel وNeon وRailway) وتوصيل البريد (Resend) ورسائل واتساب (WhatsApp). قد تعالج أدوات ذكاء اصطناعي رسائل الدعم لصياغة الردود. وقد يعالج هؤلاء المزودون البيانات في دول أخرى."] },
      { h: "مدة الاحتفاظ", p: ["يُحذف رقم أو بريد المستلم المخزن مع طلب الرمز بعد 30 يومًا. أما سجلات الحساب والسجلات المالية وتذاكر الدعم فنحتفظ بها طوال فتح حسابك وللمدة التي يتطلبها القانون."] },
      { h: "حقوقك", p: [`يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها أو تصديرها بمراسلة ${EMAIL}.`] },
    ],
  },
};

export const legalFor = (locale: string, doc: "terms" | "privacy") => (locale === "ar" ? { lang: "ar", ...ar[doc] } : { lang: "en", ...en[doc] });
