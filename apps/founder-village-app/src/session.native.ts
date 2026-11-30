import {
  authorizationOptions,
  createSessionStore,
  exchangeTokens,
  hasOidc,
  parseRuntimeConfig,
  parseSession,
  sessionSubject,
  type AuthOptions,
  type BrowserSession,
  type RuntimeConfig,
} from "@founder-village/frontend-platform";
import {
  AuthRequest,
  CodeChallengeMethod,
  ResponseType,
} from "expo-auth-session";
import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Linking } from "react-native";
import type { Screen } from "./screens";

const key = "founder-village-app.session.v1";
const redirectUri = "com.foundervillage.app://auth/callback";
const persistence = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const sessions = createSessionStore({
  read: async () =>
    parseSession(await SecureStore.getItemAsync(key, persistence)),
  write: (session) =>
    session
      ? SecureStore.setItemAsync(key, JSON.stringify(session), persistence)
      : SecureStore.deleteItemAsync(key, persistence),
});
export const currentSession = sessions.current;

export const initialScreen = (): Screen => "home";
export const watchScreen = (
  _change: (screen: Screen, deletion: boolean) => void,
) => undefined;
export const writeScreen = (_screen: Screen) => {};
export const checkoutReturned = () => false;
export const showDeletion = () => false;
export const canSignIn = hasOidc;
export const newRequestKey = randomUUID;

export function getConfig() {
  return parseRuntimeConfig({
    apiOrigin: process.env.EXPO_PUBLIC_FV_API_ORIGIN,
    authorizationEndpoint:
      process.env.EXPO_PUBLIC_FV_OIDC_AUTHORIZATION_ENDPOINT,
    tokenEndpoint: process.env.EXPO_PUBLIC_FV_OIDC_TOKEN_ENDPOINT,
    clientId: process.env.EXPO_PUBLIC_FV_OIDC_CLIENT_ID,
    audience: process.env.EXPO_PUBLIC_FV_OIDC_AUDIENCE,
  });
}

export async function restoreSession(
  config: RuntimeConfig,
  _locale: AuthOptions["locale"],
): Promise<{ session?: BrowserSession; linkFailed?: boolean }> {
  try {
    return { session: await sessions.current(config) };
  } catch {
    return { session: await sessions.read() };
  }
}

export async function signIn(
  config: RuntimeConfig,
  _screen: Screen,
  options: AuthOptions,
): Promise<BrowserSession | undefined> {
  if (!hasOidc(config)) throw new Error("Sign-in is not configured.");
  const discovery = {
    authorizationEndpoint: config.authorizationEndpoint,
    tokenEndpoint: config.tokenEndpoint,
  };
  const request = new AuthRequest({
    clientId: config.clientId,
    redirectUri,
    responseType: ResponseType.Code,
    scopes: ["openid", "profile", "email"],
    usePKCE: true,
    codeChallengeMethod: CodeChallengeMethod.S256,
    extraParams: authorizationOptions(config, options),
  });
  const response = await request.promptAsync(discovery);
  if (response.type === "cancel" || response.type === "dismiss")
    return undefined;
  if (
    response.type !== "success" ||
    response.params.state !== request.state ||
    !response.params.code ||
    !request.codeVerifier ||
    (options.link && response.params.kc_action_status !== "success")
  ) {
    throw new Error("Sign-in could not be completed.");
  }
  const session = await exchangeTokens(
    config,
    new URLSearchParams({
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code: response.params.code,
      code_verifier: request.codeVerifier,
    }),
  );
  if (
    !session ||
    (options.link && sessionSubject(session) !== options.link.subject)
  ) {
    throw new Error("Sign-in returned an invalid session.");
  }
  await sessions.replace(session);
  return session;
}

export const signOut = sessions.end;

export async function openExternal(url: string) {
  await Linking.openURL(url);
}
