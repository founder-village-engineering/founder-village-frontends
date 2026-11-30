import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium, type Browser, type Page } from "@playwright/test";
import {
  parseRuntimeConfig,
  type RuntimeConfig,
} from "../packages/frontend-platform/src/config.ts";
import { customOrigins, loadApp, type LoadedApp } from "./manifest.ts";
import { verifyOrigin } from "./pages.ts";

const issuer = "https://auth.foundervillage.org/realms/founder-village";
const protocol = issuer + "/protocol/openid-connect";

async function verifySignIn(
  page: Page,
  origin: string,
  settings: RuntimeConfig,
) {
  await page.waitForURL(
    (url) => url.origin + url.pathname === settings.authorizationEndpoint,
  );
  const params = new URL(page.url()).searchParams;
  const callback = origin + "/auth/callback";
  assert.equal(params.get("redirect_uri"), callback);
  assert.equal(params.get("client_id"), settings.clientId);
  assert.equal(params.get("audience"), settings.audience);
  assert.equal(params.get("response_type"), "code");
  assert.equal(params.get("code_challenge_method"), "S256");
  const form = page.locator("form#kc-form-login");
  await form.locator("#username").waitFor({ state: "visible" });
  await form.locator("#password").waitFor({ state: "visible" });
  const action = await form.getAttribute("action");
  assert.ok(action);
  assert.equal(new URL(action).origin, new URL(issuer).origin);

  // Read the originating app tab’s PKCE transaction before any callback runs.
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  assert.equal(new URL(page.url()).origin, origin);
  const txn = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("founder-village.oidc.v1") ?? "null"),
  );
  assert.ok(txn && txn.state && /^[A-Za-z0-9_-]{43,128}$/.test(txn.verifier));
  assert.equal(txn.redirectUri, callback);
  assert.equal(txn.state, params.get("state"));
  assert.equal(
    createHash("sha256").update(txn.verifier).digest("base64url"),
    params.get("code_challenge"),
  );
}

async function check(
  browser: Browser,
  app: LoadedApp,
  origin: string,
  revision: string,
) {
  const context = await browser.newContext({ locale: "en-US" });
  context.setDefaultTimeout(20_000);
  context.setDefaultNavigationTimeout(30_000);
  let phase = "Pages release and configuration";
  try {
    const { release, settings } = await verifyOrigin(app, origin);
    assert.equal(release.revision, revision);
    assert.equal(release.dirty, false);
    assert.equal(settings.authorizationEndpoint, protocol + "/auth");
    assert.equal(settings.tokenEndpoint, protocol + "/token");
    assert.equal(settings.clientId, "fv-member");
    assert.equal(settings.audience, "fv-api");
    const page = await context.newPage();
    assert.equal((await page.goto(origin))?.status(), 200);
    assert.equal(new URL(page.url()).origin, origin);
    const config = await page.evaluate(() => window.__FOUNDER_VILLAGE_CONFIG__);
    assert.deepEqual(parseRuntimeConfig(config), settings);

    phase = "anonymous runtime authorization";
    const statuses = await page.evaluate(
      async ({ apiOrigin, application }) => {
        const routes = [
          [application, "/v1/members/me"],
          [application, "/v1/food-deliveries/tenants"],
          ["founder-village-team", "/v1/team/tenants"],
        ] as const;
        return await Promise.all(
          routes.map(async ([appId, path]) => {
            const response = await fetch(apiOrigin + path, {
              credentials: "omit",
              redirect: "error",
              headers: { "x-application-id": appId },
              signal: AbortSignal.timeout(15_000),
            });
            return response.status;
          }),
        );
      },
      { apiOrigin: settings.apiOrigin, application: app.manifest.application },
    );
    assert.deepEqual(statuses, [401, 401, 401]);

    phase = "member sign-in and Keycloak login form";
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await verifySignIn(page, origin, settings);

    if (origin === "https://foundervillage.org") {
      phase = "direct auth hostname and member PKCE";
      await page.goto(new URL(issuer).origin, { waitUntil: "commit" });
      await verifySignIn(page, origin, settings);
    }
    console.log(
      `Verified public member sign-in, S256 PKCE and anonymous API on ${origin} at ${revision}.`,
    );
  } catch {
    // Browser errors can contain the full authorization URL and transient PKCE data.
    process.exitCode = 1;
    console.error(`Browser check failed on ${origin} during ${phase}.`);
  } finally {
    await context.close();
  }
}

async function main() {
  const revision = process.argv[2];
  assert.ok(
    process.argv.length === 3 && revision && /^[0-9a-f]{40}$/.test(revision),
  );
  const app = await loadApp("founder-village-app");
  const origins = customOrigins(app.manifest);
  assert.ok(origins.length);
  const browser = await chromium.launch();
  try {
    await Promise.all(
      origins.map((origin) => check(browser, app, origin, revision)),
    );
  } finally {
    await browser.close();
  }
}
await main().catch(() => {
  process.exitCode = 1;
  console.error(
    "Run pages:browser -- <full frontend commit> with Playwright Chromium installed.",
  );
});
