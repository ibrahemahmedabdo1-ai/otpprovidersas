import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "../../../../i18n/config";
import { getDict } from "../../../../i18n";
import { Shell } from "../../../../components/Shell";
import { pageMetadata } from "../../../../lib/seo";
import { legalFor } from "../../../../legal/content";

export const dynamicParams = false;
export function generateStaticParams() { return [{ doc: "terms" }, { doc: "privacy" }]; }

type P = { params: Promise<{ locale: string; doc: string }> };
const isDoc = (d: string): d is "terms" | "privacy" => d === "terms" || d === "privacy";

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, doc } = await params;
  if (!isLocale(locale) || !isDoc(doc)) return {};
  const d = legalFor(locale, doc);
  return pageMetadata(locale, `/legal/${doc}`, `${d.title} | OTPProvider`, d.title, { index: false });
}

export default async function Legal({ params }: P) {
  const { locale, doc } = await params;
  if (!isLocale(locale) || !isDoc(doc)) notFound();
  const d = legalFor(locale, doc);
  return (
    <Shell locale={locale} t={getDict(locale)} path={`/legal/${doc}`}>
      <div className="wrap section narrow" lang={d.lang} dir={d.lang === "ar" ? "rtl" : "ltr"}>
        <h1>{d.title}</h1>
        <p className="muted">{d.updated}</p>
        {d.sections.map((s) => (
          <section key={s.h}>
            <h2>{s.h}</h2>
            {s.p?.map((x) => <p key={x}>{x}</p>)}
            {s.ul && <ul>{s.ul.map((x) => <li key={x}>{x}</li>)}</ul>}
          </section>
        ))}
      </div>
    </Shell>
  );
}
