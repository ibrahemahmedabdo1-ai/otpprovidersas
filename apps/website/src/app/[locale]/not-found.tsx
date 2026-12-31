"use client";

import { useParams } from "next/navigation";
import { DEFAULT_LOCALE, isLocale } from "../../i18n/config";
import { UI } from "../../i18n/ui";

export default function NotFound() {
  const value = useParams().locale;
  const locale = typeof value === "string" && isLocale(value) ? value : DEFAULT_LOCALE;
  return (
    <main style={{ padding: "4rem 1rem", textAlign: "center" }}>
      <h1>404</h1>
      <p>{UI[locale].notFound}</p>
      <p><a href={`/${locale}`}>{UI[locale].home}</a></p>
    </main>
  );
}
