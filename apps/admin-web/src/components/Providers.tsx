"use client";
import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { api, type Me } from "../lib/api";
import { dirOf, isLocale, translate, type Key, type Locale } from "../i18n";
import { translateStatic } from "../i18n/auto-text";

type Ctx = {
  user: Me | null | undefined; refresh: () => Promise<void>; signOut: () => Promise<void>;
  locale: Locale; setLocale: (l: Locale) => Promise<boolean>; t: (key: Key, vars?: Record<string, string | number>) => string;
};
const C = createContext<Ctx | null>(null);
export const useApp = (): Ctx => { const v = useContext(C); if (!v) throw new Error("Providers missing"); return v; };

export function Providers({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null | undefined>(undefined);
  const [locale, setLocaleState] = useState<Locale>("en");
  const refresh = useCallback(async () => { const r = await api<Me>("GET", "/v1/auth/me"); setUser(r.ok && r.data ? r.data : null); }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  // The saved language lives in the database (users.locale), so it follows the account across browsers and devices.
  const uid = user && !user.mfaPending ? user.id : null;
  useEffect(() => {
    if (!uid) return;
    let live = true;
    void api<{ locale: string }>("GET", "/v1/preferences").then((r) => { if (live && r.ok && isLocale(r.data?.locale)) setLocaleState(r.data!.locale as Locale); });
    return () => { live = false; };
  }, [uid]);
  useEffect(() => { document.documentElement.lang = locale; document.documentElement.dir = dirOf(locale); }, [locale]);

  const setLocale = useCallback(async (l: Locale) => {
    const prev = locale;
    setLocaleState(l);                                   // switch instantly; no reload and no sign-out
    const r = await api("PUT", "/v1/preferences/locale", { locale: l });
    if (!r.ok) { setLocaleState(prev); return false; }
    return true;
  }, [locale]);
  const t = useCallback((key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars), [locale]);
  const signOut = useCallback(async () => { await api("POST", "/v1/auth/logout"); setUser(null); window.location.assign("/login"); }, []);
  const value = useMemo(() => ({ user, refresh, signOut, locale, setLocale, t }), [user, refresh, signOut, locale, setLocale, t]);
  return <C.Provider value={value}><AutoTranslate locale={locale}>{children}</AutoTranslate></C.Provider>;
}


/** Translates literal page text and common accessibility/form labels without touching user data or code samples. */
function autoTranslateNode(node: ReactNode, locale: Locale): ReactNode {
  if (typeof node === "string") {
    const trimmed = node.trim();
    if (!trimmed) return node;
    const leading = node.match(/^\\s*/)?.[0] ?? "";
    const trailing = node.match(/\\s*$/)?.[0] ?? "";
    return leading + translateStatic(locale, trimmed) + trailing;
  }
  if (Array.isArray(node)) return node.map((child) => autoTranslateNode(child, locale));
  if (!isValidElement(node)) return node;
  const tag = typeof node.type === "string" ? node.type : "";
  if (["pre", "code", "script", "style", "textarea"].includes(tag)) return node;
  const props = { ...(node.props as Record<string, unknown>) };
  for (const key of ["placeholder", "title", "aria-label", "label", "body", "description", "helperText", "emptyLabel"]) {
    const value = props[key];
    if (typeof value === "string") props[key] = translateStatic(locale, value);
  }
  if (props.children !== undefined) props.children = autoTranslateNode(props.children as ReactNode, locale);
  return cloneElement(node as ReactElement<Record<string, unknown>>, props);
}

function AutoTranslate({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <>{autoTranslateNode(children, locale)}</>;
}
