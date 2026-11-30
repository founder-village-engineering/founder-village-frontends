import { hasOidc, type RuntimeConfig } from "./config.ts";

export type BrowserSession = {
  accessToken: string;
  expiresAt: number;
  refresh?: {
    value: string;
    tokenEndpoint: string;
    clientId: string;
  };
};

const token = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 16_384 &&
  !/\s/.test(value);

export function parseSession(raw: string | null): BrowserSession | undefined {
  try {
    const saved = raw
      ? (JSON.parse(raw) as Partial<BrowserSession> | null)
      : null;
    if (
      !saved ||
      !token(saved.accessToken) ||
      typeof saved.expiresAt !== "number" ||
      !Number.isFinite(saved.expiresAt)
    )
      return;
    const { accessToken, expiresAt, refresh } = saved;
    return {
      accessToken,
      expiresAt,
      ...(refresh &&
      token(refresh.value) &&
      typeof refresh.clientId === "string" &&
      typeof refresh.tokenEndpoint === "string"
        ? { refresh }
        : {}),
    };
  } catch {
    return undefined;
  }
}

export function keycloakEndpoint(config: RuntimeConfig, path: string) {
  if (!hasOidc(config)) return;
  const url = new URL(config.authorizationEndpoint);
  const suffix = "/protocol/openid-connect/auth";
  if (!url.pathname.endsWith(suffix)) return;
  const realm = url.origin + url.pathname.slice(0, -suffix.length);
  if (config.tokenEndpoint !== `${realm}/protocol/openid-connect/token`) return;
  return realm + path;
}

// The runtime verifies the signature and permissions. The UI uses this claim
// only to avoid replacing the current account after a linking round trip.
export function sessionSubject(session: BrowserSession): string | undefined {
  try {
    const payload = session.accessToken.split(".")[1];
    if (!payload) return;
    const { sub } = JSON.parse(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
    ) as { sub?: unknown };
    if (typeof sub === "string" && sub.length > 0) return sub;
  } catch {
    return undefined;
  }
}

async function postForm(
  url: string,
  body: URLSearchParams,
  fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    const text = await response.text();
    if (text.length > 64_000) throw new Error("Invalid identity response.");
    return {
      status: response.status,
      payload: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeTokens(
  config: RuntimeConfig,
  body: URLSearchParams,
  fetcher?: typeof fetch,
) {
  if (!hasOidc(config)) throw new Error("Sign-in is not configured.");
  body.set("client_id", config.clientId);
  const { status, payload } = await postForm(
    config.tokenEndpoint,
    body,
    fetcher,
  );
  if (status === 400 && payload?.error === "invalid_grant") return;
  if (
    status !== 200 ||
    !payload ||
    !token(payload.access_token) ||
    typeof payload.expires_in !== "number" ||
    !Number.isFinite(payload.expires_in) ||
    payload.expires_in <= 0 ||
    payload.expires_in > 7_200 ||
    (payload.refresh_token !== undefined && !token(payload.refresh_token))
  )
    throw new Error("Sign-in token exchange failed.");
  const session: BrowserSession = {
    accessToken: payload.access_token,
    expiresAt: Date.now() + payload.expires_in * 1_000,
  };
  if (token(payload.refresh_token))
    session.refresh = {
      value: payload.refresh_token,
      tokenEndpoint: config.tokenEndpoint,
      clientId: config.clientId,
    };
  return session;
}

function refreshFor(config: RuntimeConfig, session: BrowserSession) {
  const refresh = session.refresh;
  if (
    refresh &&
    refresh.tokenEndpoint === config.tokenEndpoint &&
    refresh.clientId === config.clientId
  )
    return refresh;
}

export function createSessionStore(storage: {
  read(): BrowserSession | undefined | Promise<BrowserSession | undefined>;
  write(session: BrowserSession | undefined): void | Promise<void>;
}) {
  let saved: Promise<BrowserSession | undefined> | undefined;
  let refreshing: Promise<BrowserSession | undefined> | undefined;
  let revision = 0;
  let writes = Promise.resolve();
  const read = () => (saved ??= Promise.resolve().then(storage.read));

  function save(session?: BrowserSession) {
    saved = Promise.resolve(session);
    writes = writes.catch(() => {}).then(() => storage.write(session));
    return writes;
  }

  function replace(session?: BrowserSession) {
    revision++;
    refreshing = undefined;
    return save(session);
  }

  async function current(config: RuntimeConfig, rejectedToken?: string) {
    const before = revision;
    const session = await read();
    if (!session || before !== revision) return undefined;
    const refresh = refreshFor(config, session);
    if (refreshing) return refreshing;
    if (
      session.expiresAt > Date.now() + (refresh ? 15_000 : 0) &&
      session.accessToken !== rejectedToken
    )
      return session;
    if (!refresh) {
      await replace();
      return undefined;
    }
    const refreshBody = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refresh.value,
    });
    const work = exchangeTokens(config, refreshBody)
      .then(async (updated) => {
        if (before !== revision) return undefined;
        const owner = sessionSubject(session);
        if (updated && owner && sessionSubject(updated) !== owner)
          throw new Error("Session renewal returned a different account.");
        if (updated) updated.refresh ??= refresh;
        await save(updated);
        return updated;
      })
      .finally(() => {
        if (refreshing === work) refreshing = undefined;
      });
    refreshing = work;
    return work;
  }

  async function end(config: RuntimeConfig | undefined) {
    const previous = read();
    await replace();
    if (!config) return;
    const session = await previous;
    const refresh = session && refreshFor(config, session);
    const endpoint = keycloakEndpoint(
      config,
      "/protocol/openid-connect/logout",
    );
    if (endpoint && refresh) {
      await postForm(
        endpoint,
        new URLSearchParams({
          client_id: refresh.clientId,
          refresh_token: refresh.value,
        }),
      ).catch(() => {});
    }
  }

  return { read, replace, current, end };
}
