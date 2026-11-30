import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import { loadApp, productionOrigins, repositoryRoot } from "./manifest.ts";

const execute = promisify(execFile);
const usage = `Usage: npm run google:oauth -- <command> --project <id> --tier <development|production>
  plan --app <slug> --redirect-uri <broker-callback> [--redirect-uri <broker-callback> ...]
  project --account <email> [--parent <organizations/id|folders/id|none>] [--create]
  verify-client --app <slug> --redirect-uri <broker-callback> --credentials <file>

Use --parent with --create. Both plan and verify-client run offline.`;

const projectSchema = z.object({
  projectId: z.string(),
  projectNumber: z.coerce.string().regex(/^[1-9][0-9]*$/),
  lifecycleState: z.string(),
  parent: z
    .object({ id: z.string(), type: z.enum(["organization", "folder"]) })
    .optional(),
  labels: z.record(z.string(), z.string()).default({}),
});

const webClientSchema = z.object({
  web: z.object({
    project_id: z.string(),
    client_id: z.string().regex(/^[a-z0-9-]+\.apps\.googleusercontent\.com$/),
    client_secret: z.string().trim().min(1),
    redirect_uris: z.array(z.string()),
    javascript_origins: z.array(z.string()).default([]),
  }),
});

type Tier = "development" | "production";
const options = {
  project: { type: "string" },
  tier: { type: "string" },
  account: { type: "string" },
  parent: { type: "string" },
  create: { type: "boolean" },
  app: { type: "string" },
  "redirect-uri": { type: "string", multiple: true },
  credentials: { type: "string" },
} as const;

function parseOptions(args: string[]) {
  try {
    return parseArgs({ args, options }).values;
  } catch {
    throw new Error(usage);
  }
}

function validateRedirect(
  value: string,
  tier: Tier,
  frontendOrigins: string[],
) {
  const url = URL.parse(value);
  if (!url) throw new Error("Invalid Google OAuth broker callback URL.");
  const hostname = url.hostname.replace(/\.$/, "");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  const publicHttps =
    url.protocol === "https:" &&
    hostname.includes(".") &&
    !hostname.endsWith(".fv") &&
    !hostname.endsWith(".localhost") &&
    !isIP(hostname);
  const developmentLoopback =
    tier === "development" &&
    loopback &&
    ["http:", "https:"].includes(url.protocol);
  if (!publicHttps && !developmentLoopback)
    throw new Error(
      "Use a public HTTPS broker callback, or loopback in development.",
    );
  if (
    url.href !== value ||
    url.username ||
    url.password ||
    value.includes("#") ||
    value.includes("*") ||
    hostname !== url.hostname ||
    hostname.endsWith(".pages.dev") ||
    frontendOrigins.includes(url.origin)
  )
    throw new Error(
      "Use an exact broker callback URL outside the static frontend origins.",
    );
}

async function runGcloud(
  args: string[],
  account: string,
): Promise<string | undefined> {
  try {
    const { stdout } = await execute(
      "gcloud",
      [
        ...args,
        `--account=${account}`,
        "--format=json",
        "--quiet",
        "--no-log-http",
      ],
      { timeout: 120_000, maxBuffer: 64_000 },
    );
    return stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("Install the Google Cloud CLI and put gcloud on PATH.");
    // Provider diagnostics can contain private account and project metadata.
    return undefined;
  }
}

async function checkProject(
  projectId: string,
  tier: Tier,
  account: string,
  parent: string | undefined,
  create: boolean,
) {
  const describe = () =>
    runGcloud(["projects", "describe", projectId], account);
  let output = await describe();
  if (output === undefined && create && parent) {
    const id = parent.split("/")[1];
    const parentFlag = parent.startsWith("folders/")
      ? "--folder"
      : "--organization";
    await runGcloud(
      [
        "projects",
        "create",
        projectId,
        `--name=Founder Village OAuth ${tier === "production" ? "Prod" : "Dev"}`,
        `--labels=managed-by=founder-village,oauth-tier=${tier}`,
        "--no-enable-cloud-apis",
        ...(id ? [`${parentFlag}=${id}`] : []),
      ],
      account,
    );
    // Read back the same ID even if create timed out or a concurrent create won.
    output = await describe();
  }
  if (output === undefined)
    throw new Error(
      "Could not read the Google Cloud project. Check the project ID, CLI login and project permissions.",
    );
  const project = projectSchema.safeParse(parseJson(output));
  if (
    !project.success ||
    project.data.projectId !== projectId ||
    project.data.lifecycleState !== "ACTIVE"
  )
    throw new Error("gcloud did not return the requested active project.");
  const { projectNumber, parent: actual, labels } = project.data;
  const actualParent = actual ? `${actual.type}s/${actual.id}` : "none";
  if (parent && parent !== actualParent)
    throw new Error("The Google Cloud project belongs to a different parent.");
  if (
    (labels["oauth-tier"] !== undefined && labels["oauth-tier"] !== tier) ||
    (create &&
      (labels["managed-by"] !== "founder-village" ||
        labels["oauth-tier"] !== tier))
  )
    throw new Error(
      "The existing project does not have the expected Founder Village OAuth labels. Use read-only project verification for an existing unlabeled project.",
    );
  return {
    projectId,
    projectNumber,
    tier,
    parent: actualParent,
    state: "ACTIVE",
  };
}

function parseJson(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return undefined;
  }
}

async function readCredentialFile(path: string): Promise<unknown> {
  try {
    const absolute = resolve(path);
    const directory = await realpath(dirname(absolute));
    const fromRepository = relative(repositoryRoot, directory);
    if (fromRepository !== ".." && !fromRepository.startsWith(`..${sep}`))
      throw new Error();
    const file = await open(
      resolve(directory, basename(absolute)),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid?.() ||
        stat.mode & 0o077 ||
        stat.size > 64_000
      )
        throw new Error();
      return parseJson(await file.readFile("utf8"));
    } finally {
      await file.close();
    }
  } catch {
    throw new Error(
      "Use an owner-only regular credential file outside the checkout.",
    );
  }
}

async function main([command, ...args] = process.argv.slice(2)) {
  if (!command || command === "--help" || args.includes("--help")) {
    console.log(usage);
    return;
  }
  const projectCommand = command === "project";
  const verifyClient = command === "verify-client";
  if (!projectCommand && !verifyClient && command !== "plan")
    throw new Error(usage);
  const {
    project,
    tier,
    account,
    parent,
    create = false,
    app,
    "redirect-uri": redirects = [],
    credentials,
  } = parseOptions(args);
  if (!project || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project))
    throw new Error("Supply a valid Google Cloud project ID with --project.");
  if (tier !== "development" && tier !== "production")
    throw new Error("Choose --tier development or --tier production.");

  if (projectCommand) {
    if (app !== undefined || redirects.length || credentials !== undefined)
      throw new Error(usage);
    if (!account || !/^[^@\s]+@[^@\s]+$/.test(account))
      throw new Error(
        "Supply the approved Google Cloud account email with --account.",
      );
    if (
      (create && !parent) ||
      (parent !== undefined &&
        !/^(?:(?:organizations|folders)\/[1-9][0-9]*|none)$/.test(parent))
    )
      throw new Error(
        "Supply --parent organizations/ID, folders/ID, or none for project creation.",
      );
    console.log(
      JSON.stringify(
        await checkProject(project, tier, account, parent, create),
        null,
        2,
      ),
    );
    return;
  }

  if (
    account !== undefined ||
    parent !== undefined ||
    create ||
    (!verifyClient && credentials !== undefined)
  )
    throw new Error(usage);
  if (
    !app ||
    redirects.length === 0 ||
    new Set(redirects).size !== redirects.length
  )
    throw new Error(
      "Supply --app and one or more distinct --redirect-uri values from the broker.",
    );
  const { manifest } = await loadApp(app).catch(() => {
    throw new Error("Could not load a valid Founder Village app manifest.");
  });
  const deployedOrigins = productionOrigins(manifest);
  const allFrontendOrigins = [...deployedOrigins, manifest.localOrigin];
  for (const redirect of redirects)
    validateRedirect(redirect, tier, allFrontendOrigins);

  if (verifyClient) {
    if (!credentials)
      throw new Error("Supply the Console download with --credentials.");
    const result = webClientSchema.safeParse(
      await readCredentialFile(credentials),
    );
    if (!result.success || result.data.web.project_id !== project)
      throw new Error(
        "Expected Google Web application credentials for the selected project.",
      );
    const { redirect_uris: registered, javascript_origins: origins } =
      result.data.web;
    if (
      origins.length ||
      registered.length !== redirects.length ||
      !redirects.every((redirect) => registered.includes(redirect))
    )
      throw new Error(
        "The download differs from the planned Google callback or JavaScript origins.",
      );
    console.log(
      "Credential download matches the Google project and planned broker callbacks.",
    );
    return;
  }

  const frontendOrigins =
    tier === "production" ? deployedOrigins : [manifest.localOrigin];
  console.log(
    JSON.stringify(
      {
        project,
        tier,
        googleAuthPlatform: {
          clientsUrl: `https://console.cloud.google.com/auth/clients?project=${project}`,
          applicationType: "Web application",
          clientName: `${manifest.slug}-${tier}`,
          authorizedRedirectUris: redirects,
          authorizedJavaScriptOrigins: [],
        },
        founderVillageOidc: {
          browserOrigins: frontendOrigins,
          browserCallbacks: frontendOrigins.map(
            (origin) => `${origin}/auth/callback`,
          ),
        },
      },
      null,
      2,
    ),
  );
}

await main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
