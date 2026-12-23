import { createHash, randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { openSync, closeSync } from "node:fs";
import { access, mkdtemp, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const pgBin = process.env.PG_BINDIR ?? (process.platform === "darwin" ? "/opt/homebrew/opt/postgresql@17/bin" : "");
const pg = (name) => path.join(pgBin, name);
const workerRoot = process.env.LACC_WORKER_ROOT ?? path.resolve(root, "../LACC.Exchange.Automation");
const roles = ["TECHNICIAN", "ADMIN", "SUPER_ADMIN"];
const approvalUiOnly = process.argv.includes("--approval-ui-only");
const workerApiPort = Number(process.env.LOCAL_FIXTURE_WORKER_PORT ?? 5080);
const children = [];
const baseEnvironment = {
  LC_ALL: "C",
  LANG: "C",
  ...Object.fromEntries(
    ["PATH", "HOME", "USER", "TMPDIR", "TEMP", "TMP", "DOTNET_ROOT", "DOTNET_CLI_HOME"]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  ),
};
let directory,
  pool,
  databaseStarted = false,
  stopping = false;

async function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* Already exited. */
    }
  }
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(6000)]);
    if (child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        /* Already exited. */
      }
    }
  }
  await pool?.end();
  if (databaseStarted)
    await run(pg("pg_ctl"), ["-D", path.join(directory, "pg"), "stop", "-m", "fast", "-w"], { env: baseEnvironment });
  if (directory) console.log(`Synthetic local data retained at ${directory}; no hosted data was used.`);
}

function start(command, args, additions) {
  const log = openSync(path.join(directory, `process-${children.length}.log`), "a", 0o600);
  const child = spawn(command, args, {
    cwd: root,
    detached: true,
    env: { ...baseEnvironment, ...additions },
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  children.push(child);
  child.on("error", () => {
    console.error(`Local ${command} failed to start.`);
    process.exitCode = 1;
    void stop();
  });
  child.on("exit", () => {
    if (!stopping) {
      console.error(`Local ${command} exited unexpectedly.`);
      process.exitCode = 1;
      void stop();
    }
  });
  return child;
}

async function ready(port, route = "/automation", acceptClientErrors = false) {
  for (let i = 0; i < 120; i++) {
    if (stopping) throw new Error("A local preview process exited.");
    const response = await fetch(`http://localhost:${port}${route}`, {
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response?.status === 200 || (acceptClientErrors && response?.status >= 400 && response.status < 500)) {
      await response.text();
      return;
    }
    await delay(500);
  }
  throw new Error(`The local preview on port ${port} did not become ready.`);
}

process.on("SIGINT", () => {
  void stop();
});
process.on("SIGTERM", () => {
  void stop();
});

try {
  if (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")
    throw new Error("This launcher is for local development only.");
  if (process.platform === "win32")
    throw new Error("Use a local Unix PostgreSQL socket on macOS/Linux for this fixture launcher.");
  const envFiles = (await readdir(root)).filter((name) => /^\.env(?:\.|$)/.test(name) && name !== ".env.example");
  if (envFiles.length)
    throw new Error(
      "Run the fixture preview in a clean worktree without environment files; Next.js would otherwise load them.",
    );
  if (!Number.isInteger(workerApiPort) || workerApiPort < 1024 || [3111, 3112, 3113].includes(workerApiPort))
    throw new Error("LOCAL_FIXTURE_WORKER_PORT must be an available unprivileged port separate from the role ports.");
  for (const port of [3111, 3112, 3113, 3114, 3115, workerApiPort]) {
    const { createServer } = await import("node:net");
    const server = createServer();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => server.close(resolve));
    });
  }
  const workerDll = path.join(workerRoot, "LACC.Exchange.Worker/bin/Release/net10.0/LACC.Exchange.Worker.dll");
  if (!approvalUiOnly) await access(workerDll);
  directory = await mkdtemp("/tmp/lacc-local-ui-");
  const socket = path.join(directory, "socket");
  await mkdir(socket);
  await run(
    pg("initdb"),
    ["-D", path.join(directory, "pg"), "-U", "lacc_fixture", "--auth-local=trust", "--encoding=UTF8", "--no-locale"],
    { env: baseEnvironment },
  );
  await run(
    pg("pg_ctl"),
    [
      "-D",
      path.join(directory, "pg"),
      "-l",
      path.join(directory, "postgres.log"),
      "-o",
      `-k ${socket} -c listen_addresses=''`,
      "start",
      "-w",
    ],
    { env: baseEnvironment },
  );
  databaseStarted = true;
  await run(pg("createdb"), ["-h", socket, "-U", "lacc_fixture", "lacc_sim_ui"], { env: baseEnvironment });
  const databaseUrl = `postgresql://lacc_fixture@localhost/lacc_sim_ui?host=${encodeURIComponent(socket)}`;
  pool = new Pool({ connectionString: databaseUrl, max: 2 });
  for (const migration of (await readdir(path.join(root, "migrations")))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    await pool.query(await readFile(path.join(root, "migrations", migration), "utf8"));
  }
  await pool.query(await readFile(path.join(root, "db/migrations/0001_automation.sql"), "utf8"));
  await pool.query(await readFile(path.join(root, "db/migrations/0002_onboarding_automation_link.sql"), "utf8"));
  await pool.query(await readFile(path.join(root, "db/migrations/0003_execution_mode.sql"), "utf8"));
  await pool.query(await readFile(path.join(root, "db/migrations/0004_infrastructure_documents.sql"), "utf8"));
  await pool.query(await readFile(path.join(root, "db/migrations/0005_role_authorized_execution.sql"), "utf8"));
  const infrastructurePreview = JSON.parse(
    await readFile(path.join(root, "tests/fixtures/infrastructure-preview.json"), "utf8"),
  );
  const infrastructureSetId = randomUUID();
  await pool.query(
    "INSERT INTO infrastructure_document_sets (id,version,status,author,source,reviewed_at) VALUES ($1,$2,'STAGED',$3,$4,$5)",
    [
      infrastructureSetId,
      infrastructurePreview.version,
      infrastructurePreview.author,
      infrastructurePreview.source,
      infrastructurePreview.reviewedAt,
    ],
  );
  for (const section of infrastructurePreview.sections) {
    await pool.query(
      "INSERT INTO infrastructure_sections (document_set_id,section_id,section_order,category,title,evidence_label,source_ids,observed_at,content) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [
        infrastructureSetId,
        section.id,
        section.order,
        section.category,
        section.title,
        section.evidenceLabel,
        section.sourceIds,
        section.observedAt ?? null,
        JSON.stringify({ blocks: section.blocks }),
      ],
    );
  }
  await pool.query(
    "UPDATE infrastructure_document_sets SET status='PUBLISHED',published_by='Local synthetic fixture',published_at=now() WHERE id=$1",
    [infrastructureSetId],
  );
  await pool.query(
    "INSERT INTO it_onboarding_requests (id,first_name,last_name,start_date,requested_needs,work_locations,shared_drive_access,equipment_details,main_contact_email,requested_by) VALUES ($1,'Synthetic','Hire',CURRENT_DATE,$2,$3,'','', 'synthetic.hire@example.invalid','fixture')",
    ["9ea55e90-2ae2-4a4d-b92d-f087fab4e675", JSON.stringify(["Email account"]), JSON.stringify(["Main Office"])],
  );
  for (const [index, role] of roles.entries()) {
    await pool.query(
      "INSERT INTO application_users (google_subject, email, display_name, legacy_employee_uid, role) VALUES ($1,$2,$3,$4,$5)",
      [
        `local-fixture-${role.toLowerCase()}`,
        `${role.toLowerCase()}@example.invalid`,
        `Local ${role.replaceAll("_", " ")}`,
        ["agent-demo", "admin-demo", "super-demo"][index],
        role,
      ],
    );
  }
  const workerToken = randomUUID() + randomUUID();
  await pool.query(
    "INSERT INTO automation_workers (worker_id, token_sha256, capabilities, active) VALUES ($1,$2,$3,true)",
    [
      "local-fixture-worker",
      createHash("sha256").update(workerToken).digest("hex"),
      [
        "AD_ACCOUNT_CREATE",
        "EXCHANGE_MAILBOX_ENABLE",
        "IDFLOW_CARDHOLDER_CREATE",
        "IDFLOW_BADGE_PRINT",
        "EMPLOYEE_ONBOARDING",
      ],
    ],
  );
  const fixtureRoles = approvalUiOnly ? [[2, "SUPER_ADMIN"]] : roles.map((role, index) => [index, role]);
  for (const [index, role] of fixtureRoles) {
    const port = approvalUiOnly ? 3113 : 3111 + index;
    start(
      path.join(root, "node_modules", ".bin", "next"),
      ["dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)],
      {
        NODE_ENV: "development",
        AUTH_BYPASS: "true",
        LOCAL_FIXTURE_ROLE: role,
        AUTH_SECRET: randomUUID() + randomUUID(),
        DATA_BACKEND: "sql",
        TICKET_BACKEND: "fixture",
        AUTOMATION_UPN_SUFFIX: "example.invalid",
        DATABASE_URL: databaseUrl,
        APP_DATABASE_URL: databaseUrl,
        NEXT_DIST_DIR: `.next-local-${role.toLowerCase()}`,
        NOTIFICATIONS_ENABLED: "false",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    );
    await ready(port);
  }
  if (!approvalUiOnly)
    start(
      path.join(root, "node_modules", ".bin", "next"),
      ["dev", "--webpack", "--hostname", "127.0.0.1", "--port", "3114"],
      {
        NODE_ENV: "development",
        AUTH_BYPASS: "true",
        DEMO_USER_EMAIL: "employee@thelatincenter.org",
        AUTH_SECRET: randomUUID() + randomUUID(),
        DATA_BACKEND: "fixture",
        TICKET_BACKEND: "fixture",
        NEXT_DIST_DIR: ".next-local-employee",
        NOTIFICATIONS_ENABLED: "false",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    );
  if (!approvalUiOnly) await ready(3114, "/dashboard");
  if (!approvalUiOnly)
    start(
      path.join(root, "node_modules", ".bin", "next"),
      ["dev", "--webpack", "--hostname", "127.0.0.1", "--port", "3115"],
      {
        NODE_ENV: "development",
        AUTH_BYPASS: "false",
        AUTH_SECRET: randomUUID() + randomUUID(),
        DATA_BACKEND: "fixture",
        TICKET_BACKEND: "fixture",
        NEXT_DIST_DIR: ".next-local-anonymous",
        NOTIFICATIONS_ENABLED: "false",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    );
  if (!approvalUiOnly) await ready(3115, "/api/health", true);
  if (!approvalUiOnly) await mkdir(path.join(directory, "worker-home"));
  if (!approvalUiOnly)
    start("dotnet", [workerDll], {
      HOME: path.join(directory, "worker-home"),
      APPDATA: path.join(directory, "worker-home"),
      DOTNET_CLI_HOME: path.join(directory, "worker-home"),
      ASPNETCORE_ENVIRONMENT: "Development",
      DOTNET_ENVIRONMENT: "Development",
      Worker__ApiPort: String(workerApiPort),
      AUTOMATION_BROKER_URL: "http://127.0.0.1:3111/",
      AUTOMATION_WORKER_TOKEN: workerToken,
      Exchange__Adapter: "Fake",
      JobStorage__ConnectionString: `Data Source=${path.join(directory, "worker.db")}`,
      Logging__LogLevel__Default: "Warning",
    });
  for (const [index, role] of fixtureRoles)
    console.log(`${role}: http://localhost:${approvalUiOnly ? 3113 : 3111 + index}/automation`);
  console.log("Local synthetic preview ready. No connected systems are used. Press Ctrl+C to stop.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "The local fixture preview failed.");
  process.exitCode = 1;
  await stop();
}
