import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { repositoryRoot } from "./manifest.ts";

const project = "example-fv-oauth-prod";
const callback = "https://identity.example.com/google/callback";

function run(command: string, redirect = callback, extra: string[] = []) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/google-oauth.ts",
      command,
      "--app",
      "founder-village-app",
      "--project",
      project,
      "--tier",
      "production",
      "--redirect-uri",
      redirect,
      ...extra,
    ],
    { cwd: repositoryRoot, encoding: "utf8" },
  );
}

it("plans the broker's Google callback and all of the primary app's OIDC callbacks", () => {
  const result = run("plan");
  expect(result.status).toBe(0);
  const plan = JSON.parse(result.stdout);
  expect(plan.googleAuthPlatform.authorizedRedirectUris).toEqual([callback]);
  expect(plan.founderVillageOidc.browserCallbacks).toEqual([
    "https://founder-village-app.pages.dev/auth/callback",
    "https://founder-village-apps.pages.dev/auth/callback",
    "https://founderhaus.org/auth/callback",
    "https://foundervillage.org/auth/callback",
  ]);
  expect(run("plan", "https://foundervillage.org/auth/callback").status).toBe(
    1,
  );
});

it("checks the downloaded web credentials without disclosing the secret", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fv-google-oauth-test-"));
  try {
    const file = join(directory, "test-client.json");
    const fixtureValue = "obviously-fake-test-value";
    await writeFile(
      file,
      JSON.stringify({
        web: {
          project_id: project,
          client_id: "example-client.apps.googleusercontent.com",
          client_secret: fixtureValue,
          redirect_uris: [callback],
        },
      }),
      { mode: 0o600 },
    );

    const valid = run("verify-client", callback, ["--credentials", file]);
    expect(valid.status).toBe(0);
    expect(valid.stdout + valid.stderr).not.toContain(fixtureValue);
    const drift = run("verify-client", `${callback}/`, ["--credentials", file]);
    expect(drift.status).toBe(1);
    expect(drift.stderr).toContain("differs from the planned Google callback");
    expect(drift.stdout + drift.stderr).not.toContain(fixtureValue);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
