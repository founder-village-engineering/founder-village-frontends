import { memberCopy, type Locale } from "./member-copy";

const key = "founder-village-app.locale";

export async function readLocale(): Promise<Locale> {
  return localStorage.getItem(key) === "en" ? "en" : "pt-BR";
}

export async function writeLocale(locale: Locale) {
  localStorage.setItem(key, locale);
}

export function applyLocale(locale: Locale) {
  document.documentElement.lang = locale;
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute("content", memberCopy[locale].welcome);
}
