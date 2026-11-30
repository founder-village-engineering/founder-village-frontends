import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { EngineeringItem } from "../../apps/founder-village-app/src/generated/contracts/features/founder-village-team/engineering.ts";
import type { FoodDelivery } from "../../apps/founder-village-app/src/generated/contracts/food-deliveries.ts";
import type { Profile } from "../../apps/founder-village-app/src/generated/contracts/members.ts";
import type {
  Conversation,
  Message,
} from "../../apps/founder-village-app/src/generated/contracts/features/founder-village-team/index.ts";

const origin = "http://127.0.0.1:43913";
const team = { id: randomUUID(), name: "Synthetic engineering team" };
const village = { id: randomUUID(), name: "Synthetic village" };
const now = () => new Date().toISOString();
test.use({ baseURL: origin });

async function navigate(page: Page, section: string) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: section, exact: true })
    .click();
}

async function configureTestIdentity(page: Page) {
  await page.route("**/runtime-config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'window.__FOUNDER_VILLAGE_CONFIG__ = {apiOrigin:"https://api.fv",authorizationEndpoint:"https://identity.example.test/authorize",tokenEndpoint:"https://identity.example.test/token",clientId:"fixture-app"};',
    }),
  );
}

test("the public sign-in entry starts PKCE and an existing member returns home", async ({
  page,
}) => {
  await configureTestIdentity(page);
  let authorizations = 0;
  await page.route("https://identity.example.test/authorize?*", (route) => {
    authorizations++;
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("redirect_uri")).toBe(origin + "/auth/callback");
    expect(query.get("code_challenge_method")).toBe("S256");
    return route.fulfill({
      status: 302,
      headers: { location: origin + "/auth/callback?error=access_denied" },
    });
  });
  await page.goto("/auth/sign-in");
  await expect(
    page.getByText("Não foi possível entrar. Tente novamente."),
  ).toBeVisible();
  await expect(page).toHaveURL(origin + "/");

  await page.evaluate(
    (accessToken) =>
      sessionStorage.setItem(
        "founder-village.session.v1",
        JSON.stringify({ accessToken, expiresAt: Date.now() + 900_000 }),
      ),
    randomUUID(),
  );
  await page.route("https://api.fv/v1/**", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/auth/sign-in");
  await expect(
    page.getByRole("heading", { name: /Welcome to the Village/i }),
  ).toBeVisible();
  await expect(page).toHaveURL(origin + "/");
  expect(authorizations).toBe(1);
});

test("free enrollment, premium status, deliveries, engineering, and private chats share one session", async ({
  page,
}) => {
  test.setTimeout(45_000);
  let profile: Profile | null = null;
  let delivery: FoodDelivery | undefined;
  let item: EngineeringItem | undefined;
  let chat: Conversation | undefined;
  let premium = false;
  const sessionToken = randomUUID();
  const messages: Message[] = [];
  const bot = {
    id: randomUUID(),
    name: "Synthetic garden bot",
    description: "",
    visibility: "team",
    instructions: null,
    configuration: null,
    canManage: false,
    createdAt: now(),
  };
  const bots = [bot];

  await configureTestIdentity(page);
  await page.route("https://identity.example.test/authorize?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("redirect_uri")).toBe(`${origin}/auth/callback`);
    expect(query.get("code_challenge_method")).toBe("S256");
    return route.fulfill({
      status: 302,
      headers: {
        location: `${origin}/auth/callback?code=fixture&state=${query.get("state")}`,
      },
    });
  });
  await page.route("https://identity.example.test/token", (route) =>
    route.fulfill({
      json: { access_token: sessionToken, expires_in: 900 },
    }),
  );
  await page.route("https://api.fv/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(3);
    const write = request.method() === "POST";
    const data = write ? request.postDataJSON() : undefined;
    const headers = request.headers();
    expect(headers.authorization).toBe(`Bearer ${sessionToken}`);
    const json = (value: unknown) => route.fulfill({ json: value });

    if (path.startsWith("/members/")) {
      expect(headers["x-application-id"]).toBe("founder-village-app");
      if (path === "/members/me") {
        if (write) profile = { ...data, id: randomUUID() };
        return json({ profile });
      }
      if (path === "/members/directory")
        return json({ members: [], next: null });
      if (path === "/members/membership")
        return json({
          tier: premium ? "paid" : "free",
          checkout: null,
          offers: [],
        });
    }
    if (path === "/food-deliveries/tenants") {
      expect(headers["x-application-id"]).toBe("founder-village-app");
      return json([village]);
    }
    if (path === "/team/tenants") return json([team]);
    if (path === "/founders/me" || path === "/food-deliveries") {
      expect(headers["x-application-id"]).toBe("founder-village-app");
      expect(headers["x-tenant-id"]).toBe(village.id);
      if (path === "/founders/me")
        return json({
          id: randomUUID(),
          tenantId: village.id,
          fullName: "Synthetic founder",
          email: "founder@example.test",
          companies: [{ id: randomUUID(), name: "Synthetic Canopy" }],
          balance: { currency: "BRL", balanceCents: 0 },
        });
      if (!write) return json(delivery ? [delivery] : []);
      expect(headers["idempotency-key"]).toMatch(/^[a-f0-9-]{36}$/);
      expect(data.subtotalCents).toBe(4250);
      delivery = {
        ...data,
        id: randomUUID(),
        totalCents: 4250,
        currency: "BRL",
        status: "placed",
        placedAt: now(),
        createdAt: now(),
        expenseId: randomUUID(),
        expenseStatus: "posted",
      };
      return json(delivery);
    }

    expect(headers["x-application-id"]).toBe("founder-village-team");
    expect(headers["x-tenant-id"]).toBe(team.id);
    if (path === "/team/engineering/items") {
      if (!write) return json({ items: item ? [item] : [], next: null });
      item = {
        ...data,
        id: randomUUID(),
        status: "backlog",
        revision: 1,
        createdAt: now(),
        updatedAt: now(),
      };
      return json(item);
    }
    if (item && path === `/team/engineering/items/${item.id}/status`) {
      expect(data.revision).toBe(item.revision);
      item = {
        ...item,
        status: data.status,
        revision: item.revision + 1,
        updatedAt: now(),
      };
      return json(item);
    }
    if (path === "/team/bots") {
      if (!write) return json({ items: bots, next: null });
      expect(data.visibility).toBe("private");
      const created = { ...bot, ...data, id: randomUUID(), canManage: true };
      bots.unshift({ ...created, instructions: null });
      return json(created);
    }
    if (path === "/team/conversations") {
      if (!write) return json({ items: chat ? [chat] : [], next: null });
      expect(data.botId).toBe(bot.id);
      chat = { ...data, id: randomUUID(), createdAt: now() };
      return json(chat);
    }
    if (path === "/team/capabilities") return json({ repliesAvailable: true });
    if (chat && path === `/team/conversations/${chat.id}/messages`) {
      if (!write) return json({ items: [...messages].reverse(), next: null });
      const message: Message = {
        id: randomUUID(),
        conversationId: chat.id,
        content: data.content,
        authorName: null,
        role: "user",
        position: 1,
        createdAt: now(),
      };
      messages.push(message);
      return json(message);
    }
    if (chat && path === `/team/conversations/${chat.id}/replies`) {
      expect(data.messageId).toBe(messages[0]?.id);
      const reply: Message = {
        id: randomUUID(),
        conversationId: chat.id,
        content: "Synthetic bot reply.",
        authorName: null,
        role: "assistant",
        position: 2,
        createdAt: now(),
      };
      messages.push(reply);
      return json(reply);
    }
    return route.fulfill({ status: 404, json: { error: "fixture_path" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Good things grow together/i }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Create free account" })
    .press("Enter");
  await expect(page).toHaveURL(/\/profile$/);
  await page.getByLabel("Display name").fill("Synthetic Villager");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.getByLabel("Search members")).toBeVisible();

  await navigate(page, "Membership");
  await expect(page.getByText("Free member", { exact: true })).toBeVisible();
  premium = true;
  await page.reload();
  await expect(page.getByText("Premium member", { exact: true })).toBeVisible();

  await navigate(page, "Food deliveries");
  await expect(
    page.getByText("Synthetic Canopy", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Provider order ID").fill("SYNTHETIC-ORDER");
  await page
    .getByLabel("Restaurant", { exact: true })
    .fill("Synthetic Kitchen");
  await page.getByLabel("Delivery address").fill("Synthetic reception");
  await page.getByLabel("Subtotal (BRL)").fill("42,50");
  await expect(page.getByText(/Total R\$\s*42,50/)).toBeVisible();
  await page.getByRole("button", { name: "Log delivery" }).click();
  await expect(page.getByText("Delivery and expense saved.")).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Synthetic Kitchen", { exact: true }),
  ).toBeVisible();

  await navigate(page, "Engineering");
  await page
    .getByLabel("Title", { exact: true })
    .fill("Synthetic deployment review");
  await page.getByRole("button", { name: "Add work item" }).click();
  await page
    .getByRole("button", { name: "Move Synthetic deployment review to Done" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Done", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Done", exact: true }),
  ).toBeVisible();

  await navigate(page, "Bot chats");
  await page.getByRole("button", { name: "Manage bots" }).click();
  await page.getByRole("button", { name: "Create bot" }).click();
  await page.getByLabel("Bot name").fill("Synthetic private bot");
  await page
    .getByLabel("Instructions", { exact: true })
    .fill("Use synthetic examples.");
  await page.getByRole("button", { name: "Save bot" }).click();
  await expect(
    page.getByRole("button", { name: "Edit Synthetic private bot" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to conversations" }).click();
  await page.getByRole("button", { name: "New conversation" }).click();
  await page.getByLabel("Conversation title").fill("Synthetic conversation");
  await page.getByRole("button", { name: bot.name }).click();
  await page.getByRole("button", { name: "Start conversation" }).click();
  await page
    .getByLabel("Message", { exact: true })
    .fill("Synthetic private message.");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: "Generate bot reply" }).click();
  await expect(
    page.getByText("Synthetic bot reply.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: "Synthetic conversation", exact: true })
    .click();
  await expect(
    page.getByText("Synthetic private message.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Synthetic bot reply.", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("renews an expired member session and links a wallet without switching accounts", async ({
  page,
}) => {
  const issuer = "https://identity.example.test/realms/founder-village";
  const protocol = issuer + "/protocol/openid-connect";
  const clientId = "fv-member";
  const access = (sub: string) =>
    `fixture.${Buffer.from(JSON.stringify({ sub, id: randomUUID() })).toString("base64url")}.signature`;
  const owner = randomUUID();
  const expired = access(owner);
  let active = expired;
  let refreshExchanges = 0;
  let linked = false;
  await page.route("**/runtime-config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.__FOUNDER_VILLAGE_CONFIG__ = ${JSON.stringify({ apiOrigin: "https://api.fv", authorizationEndpoint: protocol + "/auth", tokenEndpoint: protocol + "/token", clientId })};`,
    }),
  );
  await page.addInitScript(
    (session) => {
      if (sessionStorage.getItem("synthetic-initialized")) return;
      sessionStorage.setItem("synthetic-initialized", "true");
      sessionStorage.setItem(
        "founder-village.session.v1",
        JSON.stringify(session),
      );
    },
    {
      accessToken: expired,
      expiresAt: Date.now() - 1_000,
      refresh: {
        value: randomUUID(),
        tokenEndpoint: protocol + "/token",
        clientId,
      },
    },
  );
  await page.route(protocol + "/token", (route) => {
    const request = new URLSearchParams(route.request().postData() ?? "");
    expect(request.get("client_id")).toBe(clientId);
    let issued: string;
    if (request.get("grant_type") === "refresh_token") {
      refreshExchanges++;
      expect(request.get("refresh_token")).toBeTruthy();
      active = issued = access(owner);
    } else if (request.get("code") === "synthetic-solana-link") {
      linked = true;
      active = issued = access(owner);
    } else {
      expect(request.get("code")).toBe("synthetic-google-other-user");
      issued = access(randomUUID());
    }
    return route.fulfill({
      json: {
        access_token: issued,
        refresh_token: randomUUID(),
        expires_in: 300,
      },
    });
  });
  await page.route(protocol + "/auth?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const action = query.get("kc_action");
    expect(["idp_link:solana", "idp_link:google"]).toContain(action);
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("ui_locales")).toBe("en");
    const callback = new URL(origin + "/auth/callback");
    callback.search = new URLSearchParams({
      state: query.get("state")!,
      kc_action_status: "success",
      code:
        action === "idp_link:solana"
          ? "synthetic-solana-link"
          : "synthetic-google-other-user",
    }).toString();
    return route.fulfill({ status: 302, headers: { location: callback.href } });
  });
  await page.route(issuer + "/account/linked-accounts", (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${active}`);
    return route.fulfill({
      json: [
        {
          providerAlias: "solana",
          connected: linked,
        },
        { providerAlias: "google", connected: false },
      ],
    });
  });
  await page.route("https://api.fv/v1/**", (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${active}`);
    return route.fulfill({ json: [] });
  });
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Métodos de acesso", exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  expect(refreshExchanges).toBe(1);
  await page
    .getByRole("button", { name: "English", exact: true })
    .press("Enter");
  await page
    .getByRole("button", { name: "Connect a Solana wallet", exact: true })
    .click();
  await expect(page).toHaveURL(origin + "/settings");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page
    .getByRole("button", { name: "Connect Google", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "We could not connect that sign-in method",
  );
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Sign-in methods", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  expect(refreshExchanges).toBe(1);
});

test("members without a team see an access message on a bookmarked engineering page", async ({
  page,
}) => {
  await page.addInitScript(
    (accessToken) =>
      sessionStorage.setItem(
        "founder-village.session.v1",
        JSON.stringify({ accessToken, expiresAt: Date.now() + 900_000 }),
      ),
    randomUUID(),
  );
  await page.route("https://api.fv/v1/**", async (route) => {
    expect(["/v1/team/tenants", "/v1/food-deliveries/tenants"]).toContain(
      new URL(route.request().url()).pathname,
    );
    await route.fulfill({ json: [] });
  });
  await page.goto("/engineering");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(
    page.getByText("This area is for internal team members.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add work item" })).toHaveCount(
    0,
  );
  await navigate(page, "Home");
  await expect(
    page.getByRole("button", { name: "Bot chats", exact: true }),
  ).toHaveCount(0);
});
