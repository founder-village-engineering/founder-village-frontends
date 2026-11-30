import * as SecureStore from "expo-secure-store";
import type { Locale } from "./member-copy";

const key = "founder-village-app.locale";

export async function readLocale(): Promise<Locale> {
  return (await SecureStore.getItemAsync(key)) === "en" ? "en" : "pt-BR";
}

export async function writeLocale(locale: Locale) {
  await SecureStore.setItemAsync(key, locale);
}

export function applyLocale(_locale: Locale) {}
