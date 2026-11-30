import {
  beginSignIn,
  clearSignIn,
  completeSignIn,
  createSessionStore,
  hasOidc,
  parseRuntimeConfig,
  readBrowserSession,
  runtimeConfig,
  writeBrowserSession,
  uuid,
  type AuthOptions,
  type BrowserSession,
  type RuntimeConfig,
} from "@founder-village/frontend-platform";
import { screenPaths, type Screen } from "./screens";

const returnPath = "founder-village-app.auth-return.v1";
const deletionPath = "/account/delete";
const checkoutPath = "/membership?checkout=return";
const sessions = createSessionStore({
  read: readBrowserSession,
  write: writeBrowserSession,
});
export const currentSession = sessions.current;

export { uuid as newRequestKey };

export function getConfig() {
  if (import.meta.env.DEV && import.meta.env.VITE_FV_OIDC_CLIENT_ID) {
    return parseRuntimeConfig({
      apiOrigin:
        import.meta.env.VITE_FV_RUNTIME_API_ORIGIN || runtimeConfig().apiOrigin,
      authorizationEndpoint: import.meta.env
        .VITE_FV_OIDC_AUTHORIZATION_ENDPOINT,
      tokenEndpoint: import.meta.env.VITE_FV_OIDC_TOKEN_ENDPOINT,
      clientId: import.meta.env.VITE_FV_OIDC_CLIENT_ID,
      audience: import.meta.env.VITE_FV_OIDC_AUDIENCE,
    });
  }
  return runtimeConfig();
}

function requestedPath() {
  if (window.location.pathname !== "/auth/callback")
    return window.location.pathname;
  return callbackReturn().split("?")[0];
}

function callbackReturn() {
  const saved = sessionStorage.getItem(returnPath);
  return saved === deletionPath ||
    saved === checkoutPath ||
    Object.values(screenPaths).some((path) => path === saved)
    ? saved!
    : "/";
}

export function showDeletion() {
  return requestedPath() === deletionPath;
}

export function initialScreen(): Screen {
  if (showDeletion()) return "profile";
  if (new URLSearchParams(window.location.search).has("checkout"))
    return "membership";
  const pathname = requestedPath();
  return (
    (Object.keys(screenPaths) as Screen[]).find(
      (screen) => screenPaths[screen] === pathname,
    ) ?? "home"
  );
}

export function watchScreen(
  change: (screen: Screen, deletion: boolean) => void,
) {
  const update = () => change(initialScreen(), showDeletion());
  window.addEventListener("popstate", update);
  return () => window.removeEventListener("popstate", update);
}

export function writeScreen(screen: Screen) {
  const url = screenPaths[screen];
  if (window.location.pathname !== url || window.location.search)
    window.history.pushState({}, "", url);
}

export function checkoutReturned() {
  if (window.location.pathname === "/auth/callback")
    return callbackReturn() === checkoutPath;
  return (
    new URLSearchParams(window.location.search).get("checkout") === "return"
  );
}

async function restore(config: RuntimeConfig) {
  try {
    return await sessions.current(config);
  } catch {
    return sessions.read();
  } // A provider outage can be retried by the next request.
}

export async function restoreSession(
  config: RuntimeConfig,
  locale: AuthOptions["locale"],
) {
  if (window.location.pathname === "/auth/sign-in") {
    // Consume the entry URL so Back and a declined request return to the app.
    window.history.replaceState({}, "", "/");
    return {
      session:
        (await restore(config)) ?? (await signIn(config, "home", { locale })),
    };
  }
  if (window.location.pathname !== "/auth/callback")
    return { session: await restore(config) };
  const next = callbackReturn();
  try {
    const session = await completeSignIn(config, undefined, false);
    if (session) await sessions.replace(session);
    return { session };
  } catch (error) {
    if (next !== screenPaths.settings) throw error;
    const session = await restore(config);
    if (!session) throw error;
    return { session, linkFailed: true };
  } finally {
    clearSignIn();
    sessionStorage.removeItem(returnPath);
    window.history.replaceState({}, "", next);
  }
}

export async function signIn(
  config: RuntimeConfig,
  screen: Screen,
  options: AuthOptions,
): Promise<BrowserSession | undefined> {
  sessionStorage.setItem(
    returnPath,
    options.link
      ? screenPaths.settings
      : showDeletion()
        ? deletionPath
        : screen === "membership" && checkoutReturned()
          ? checkoutPath
          : screenPaths[screen],
  );
  await beginSignIn(config, options);
  return undefined;
}

export async function signOut(config?: RuntimeConfig) {
  clearSignIn();
  sessionStorage.removeItem(returnPath);
  await sessions.end(config);
}

export function canSignIn(config: RuntimeConfig) {
  return hasOidc(config);
}

export function openExternal(url: string) {
  window.location.assign(url);
  return Promise.resolve();
}
