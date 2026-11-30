import { hasOidc, type RuntimeConfig } from "./config.ts";
import {
  exchangeTokens,
  parseSession,
  sessionSubject,
  type BrowserSession,
} from "./tokens.ts";
export type { BrowserSession } from "./tokens.ts";

export type MemberProvider = "google" | "solana";
export type AuthOptions = {
  locale?: "pt-BR" | "en";
  link?: { provider: MemberProvider; subject: string };
};

const sessionKey = "founder-village.session.v1";
const transactionKey = "founder-village.oidc.v1";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function randomValue(bytes = 32): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64url(value);
}

async function challenge(verifier: string): Promise<string> {
  return base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
}

export function readBrowserSession() {
  return parseSession(sessionStorage.getItem(sessionKey));
}

export function writeBrowserSession(session?: BrowserSession) {
  if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
  else sessionStorage.removeItem(sessionKey);
}

export function loadSession() {
  const value = readBrowserSession();
  if (value && value.expiresAt > Date.now() + 5_000) return value;
  if (!value?.refresh) writeBrowserSession();
}

export function saveDevelopmentSession(accessToken: string, ttlSeconds = 3600) {
  if (!accessToken || accessToken.length > 16_384)
    throw new Error("Development access token is invalid.");
  const session = {
    accessToken,
    expiresAt: Date.now() + Math.min(Math.max(ttlSeconds, 60), 7200) * 1000,
  };
  writeBrowserSession(session);
  return session;
}

export function clearSession(): void {
  writeBrowserSession();
  clearSignIn();
}

export function clearSignIn() {
  sessionStorage.removeItem(transactionKey);
}

export function authorizationOptions(
  config: RuntimeConfig,
  options: AuthOptions,
) {
  const values: Record<string, string> = {};
  if (config.audience) values.audience = config.audience;
  if (options.locale) values.ui_locales = options.locale;
  if (options.link) values.kc_action = `idp_link:${options.link.provider}`;
  return values;
}

export async function beginSignIn(
  config: RuntimeConfig,
  options: AuthOptions = {},
): Promise<void> {
  if (!hasOidc(config)) throw new Error("Sign-in is not configured.");
  const verifier = randomValue(64);
  const state = randomValue();
  const redirectUri = `${window.location.origin}/auth/callback`;
  sessionStorage.setItem(
    transactionKey,
    JSON.stringify({ verifier, state, redirectUri, link: options.link }),
  );
  const url = new URL(config.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await challenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  for (const [name, value] of Object.entries(
    authorizationOptions(config, options),
  ))
    url.searchParams.set(name, value);
  window.location.assign(url);
}

export async function completeSignIn(
  config: RuntimeConfig,
  fetcher?: typeof fetch,
  persist = true,
): Promise<BrowserSession | undefined> {
  const current = new URL(window.location.href);
  const code = current.searchParams.get("code");
  const state = current.searchParams.get("state");
  if (!code && !state && !current.searchParams.has("error"))
    return loadSession();
  const raw = sessionStorage.getItem(transactionKey);
  clearSignIn();
  if (!raw) throw new Error("Sign-in transaction expired.");
  const transaction = JSON.parse(raw) as {
    verifier?: unknown;
    state?: unknown;
    redirectUri?: unknown;
    link?: AuthOptions["link"];
  };
  if (
    !code ||
    !state ||
    transaction.state !== state ||
    typeof transaction.verifier !== "string" ||
    typeof transaction.redirectUri !== "string"
  )
    throw new Error("Sign-in state did not match.");
  if (
    transaction.link &&
    current.searchParams.get("kc_action_status") !== "success"
  )
    throw new Error("Account linking was not completed.");
  const session = await exchangeTokens(
    config,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: transaction.redirectUri,
      code_verifier: transaction.verifier,
    }),
    fetcher,
  );
  if (
    !session ||
    (transaction.link && sessionSubject(session) !== transaction.link.subject)
  )
    throw new Error(
      "Sign-in returned a different account or an invalid session.",
    );
  if (persist) {
    writeBrowserSession(session);
    history.replaceState({}, "", "/");
  }
  return session;
}
