import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const portalRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerRoot = path.resolve(portalRoot, "../LACC.Exchange.Automation");
const workerProject = path.join(workerRoot, "LACC.Exchange.Worker/LACC.Exchange.Worker.csproj");
const databaseUrl = process.env.DATABASE_URL;
const portalPort = 3409;
const brokerUrl = `http://127.0.0.1:${portalPort}/`;
const workerToken = `simulation-${randomUUID()}-${randomUUID()}`;
const parseableDatabaseUrl = databaseUrl?.replace(/^(postgres(?:ql)?:\/\/(?:[^/?#@]+@)?)(\/)/i, "$1localhost$2");
const database = parseableDatabaseUrl ? new URL(parseableDatabaseUrl) : null;
const databaseSocketDirectory = database?.searchParams.get("host");
const databasePort = Number(database?.searchParams.get("port") ?? "5432");
const children = [];
let workerDataDirectory;
const execFileAsync = promisify(execFile);

async function assertLocalDatabase() {
  if (!database || database.hostname !== "localhost" || !databaseSocketDirectory?.startsWith("/")) {
    throw new Error("DATABASE_URL must use a local PostgreSQL Unix-domain socket, not TCP or a tunnel.");
  }
  if (!/^lacc_(sim|test|onboarding)/i.test(database.pathname.slice(1))) {
    throw new Error("Use a disposable database whose name begins with lacc_sim, lacc_test, or lacc_onboarding.");
  }
  const socket = await stat(path.join(databaseSocketDirectory, `.s.PGSQL.${databasePort}`)).catch(() => null);
  if (!socket?.isSocket()) throw new Error("DATABASE_URL must point to an existing local PostgreSQL socket.");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function hashAutomationJob(jobType, parameters) {
  return createHash("sha256").update(canonicalJson({ jobType, parameters })).digest("hex");
}

function childEnvironment(additions) {
  const allowed = ["PATH", "HOME", "USER", "TMPDIR", "TEMP", "TMP", "DOTNET_ROOT", "DOTNET_CLI_HOME"];
  return Object.fromEntries([
    ...allowed.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]),
    ...Object.entries(additions),
  ]);
}

function startChild(command, args, options) {
  const child = spawn(command, args, {
    detached: process.platform !== "win32",
    stdio: ["ignore", "ignore", "ignore"],
    ...options,
  });
  children.push(child);
  return child;
}

function signalChild(child, signal) {
  if (child.pid === undefined) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    // The process may already have exited.
  }
}

async function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  return Promise.race([
    new Promise((resolve) => child.once("exit", () => resolve(true))),
    delay(timeoutMs).then(() => false),
  ]);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  signalChild(child, "SIGINT");
  if (await waitForExit(child, 5_000)) return;
  signalChild(child, "SIGTERM");
  if (await waitForExit(child, 5_000)) return;
  signalChild(child, "SIGKILL");
  await waitForExit(child, 5_000);
}

async function waitForPortal(portal) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (portal.exitCode !== null) throw new Error("The local portal process exited before becoming ready.");
    try {
      const response = await fetch(`http://127.0.0.1:${portalPort}/api/automation/worker/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capabilities: ["EMPLOYEE_ONBOARDING"] }),
        signal: AbortSignal.timeout(1_000),
      });
      if (response.status === 401) return;
    } catch {
      await delay(250);
    }
  }
  throw new Error("The local portal did not become ready within 30 seconds.");
}

async function createApprovedOnboardingJob(pool) {
  const tenantId = randomUUID();
  const requesterId = randomUUID();
  const approverId = randomUUID();
  const workerId = `simulation-${randomUUID()}`;
  const jobId = randomUUID();
  const parameters = {
    employee: {
      givenName: "Synthetic",
      surname: "Employee",
      displayName: "Synthetic Employee",
      samAccountName: `sim${randomUUID().replaceAll("-", "").slice(0, 14)}`,
      userPrincipalName: `synthetic-${randomUUID()}@example.test`,
      email: `synthetic-${randomUUID()}@example.test`,
      department: "Test",
      title: "Simulation",
    },
    createMailbox: true,
    createCardholder: true,
    printBadge: true,
  };
  const jobType = "EMPLOYEE_ONBOARDING";
  const payloadHash = hashAutomationJob(jobType, parameters);
  const workerTokenHash = createHash("sha256").update(workerToken, "utf8").digest("hex");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO application_users (id, entra_tenant_id, entra_object_id, email, display_name, role) VALUES ($1, $2, $3, $4, 'Simulation requester', 'ADMIN'), ($5, $2, $6, $7, 'Simulation approver', 'SUPER_ADMIN')",
      [
        requesterId,
        tenantId,
        randomUUID(),
        `requester-${requesterId}@example.test`,
        approverId,
        randomUUID(),
        `approver-${approverId}@example.test`,
      ],
    );
    await client.query(
      "INSERT INTO automation_workers (worker_id, token_sha256, capabilities) VALUES ($1, $2, ARRAY['EMPLOYEE_ONBOARDING', 'AD_ACCOUNT_CREATE', 'EXCHANGE_MAILBOX_ENABLE', 'IDFLOW_CARDHOLDER_CREATE', 'IDFLOW_BADGE_PRINT'])",
      [workerId, workerTokenHash],
    );
    await client.query(
      "INSERT INTO automation_jobs (id, job_type, status, requester_id, idempotency_key, payload, payload_sha256) VALUES ($1, $2, 'PENDING_APPROVAL', $3, $4, $5, $6)",
      [jobId, jobType, requesterId, randomUUID(), parameters, payloadHash],
    );
    await client.query(
      "INSERT INTO automation_approvals (job_id, job_type, requester_id, status, payload_sha256) VALUES ($1, $2, $3, 'PENDING', $4)",
      [jobId, jobType, requesterId, payloadHash],
    );
    await client.query(
      "INSERT INTO automation_job_steps (job_id, step_key, status) VALUES ($1, 'ad-account', 'PENDING'), ($1, 'exchange-mailbox', 'PENDING'), ($1, 'idflow-cardholder', 'PENDING'), ($1, 'idflow-badge-print', 'PENDING')",
      [jobId],
    );
    await client.query(
      "UPDATE automation_approvals SET status = 'APPROVED', approver_id = $2, decided_at = now() WHERE job_id = $1",
      [jobId, approverId],
    );
    await client.query("UPDATE automation_jobs SET status = 'APPROVED' WHERE id = $1", [jobId]);
    await client.query("UPDATE automation_jobs SET status = 'QUEUED' WHERE id = $1", [jobId]);
    await client.query("COMMIT");
    return jobId;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function assertLocalPostgreSqlCluster(pool) {
  let server;
  let controlData;
  try {
    server = await pool.query(
      "SELECT (pg_control_system()).system_identifier::text AS system_identifier, current_setting('data_directory') AS data_directory",
    );
    controlData = await execFileAsync("pg_controldata", [server.rows[0].data_directory], {
      env: childEnvironment({ PATH: process.env.PATH ?? "" }),
      timeout: 5_000,
    });
  } catch {
    throw new Error("Could not verify the local PostgreSQL cluster; use a local server with pg_controldata available.");
  }
  const localSystemIdentifier = /Database system identifier:\s*(\d+)/.exec(controlData.stdout)?.[1];
  if (!localSystemIdentifier || localSystemIdentifier !== server.rows[0].system_identifier) {
    throw new Error("The PostgreSQL socket does not lead to this machine's local database cluster.");
  }
}

async function waitForCompletion(pool, jobId, worker) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (worker.exitCode !== null) throw new Error("The .NET worker exited before completing the simulated job.");
    const result = await pool.query(
      "SELECT jobs.status, attempts.outcome AS attempt_outcome FROM automation_jobs jobs LEFT JOIN automation_job_attempts attempts ON attempts.job_id = jobs.id AND attempts.attempt_number = jobs.attempt_count WHERE jobs.id = $1",
      [jobId],
    );
    if (result.rows[0]?.status === "COMPLETED") return;
    if (["FAILED", "MANUAL_RECONCILIATION", "CANCELLED"].includes(result.rows[0]?.status)) {
      throw new Error(`The simulated onboarding ended in ${result.rows[0].status}.`);
    }
    await delay(500);
  }
  throw new Error("The .NET worker did not complete the simulated onboarding within 60 seconds.");
}

await assertLocalDatabase();
const pool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000 });
try {
  await assertLocalPostgreSqlCluster(pool);
  const schema = await pool.query("SELECT to_regclass('public.automation_jobs') AS jobs");
  if (!schema.rows[0]?.jobs)
    throw new Error("Apply db/migrations/0001_automation.sql to this disposable database first.");
  const portCheck = await fetch("http://127.0.0.1:5080/healthz", { signal: AbortSignal.timeout(500) }).catch(
    () => null,
  );
  if (portCheck)
    throw new Error("Port 5080 is already serving an application; stop it before running this local simulation.");
  const portalPortCheck = await fetch(`http://127.0.0.1:${portalPort}/api/health`, {
    signal: AbortSignal.timeout(500),
  }).catch(() => null);
  if (portalPortCheck)
    throw new Error(
      `Port ${portalPort} is already serving an application; stop it before running this local simulation.`,
    );

  const jobId = await createApprovedOnboardingJob(pool);
  const portal = startChild("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(portalPort)], {
    cwd: portalRoot,
    env: childEnvironment({
      NODE_ENV: "development",
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: "local-simulation-only-secret-not-for-production",
      DATA_BACKEND: "fixture",
    }),
  });
  await waitForPortal(portal);

  workerDataDirectory = path.join(tmpdir(), `lacc-worker-e2e-${randomUUID()}`);
  const worker = startChild("dotnet", ["run", "--project", workerProject, "--configuration", "Release", "--no-build"], {
    cwd: workerRoot,
    env: childEnvironment({
      ASPNETCORE_ENVIRONMENT: "Development",
      AUTOMATION_BROKER_URL: brokerUrl,
      AUTOMATION_WORKER_TOKEN: workerToken,
      Exchange__Adapter: "Fake",
      JobStorage__ConnectionString: `Data Source=${path.join(workerDataDirectory, "jobs.db")}`,
      Logging__LogLevel__Default: "Warning",
    }),
  });
  await waitForCompletion(pool, jobId, worker);
  const steps = await pool.query(
    "SELECT step_key, status, outcome FROM automation_job_steps WHERE job_id = $1 ORDER BY CASE step_key WHEN 'ad-account' THEN 1 WHEN 'exchange-mailbox' THEN 2 WHEN 'idflow-cardholder' THEN 3 ELSE 4 END",
    [jobId],
  );
  if (
    steps.rows.length !== 4 ||
    steps.rows.some(
      (step) => step.status !== "COMPLETED" || !String(step.outcome.summary).startsWith("SIMULATION ONLY:"),
    )
  ) {
    throw new Error("The portal did not persist four explicit simulation-only step outcomes.");
  }
  console.log(
    "Cross-repository simulated onboarding passed: the portal approved the job, the .NET worker completed four simulation-only steps, and PostgreSQL recorded the results.",
  );
} finally {
  for (const child of children.reverse()) await stopChild(child);
  await pool.end();
  if (workerDataDirectory) await rm(workerDataDirectory, { recursive: true, force: true });
}
