import "server-only";

const productionSpreadsheetId = "18YbqQZbxXLHm3gI51UH_EphsSW1X7RBueM7YDeOhrfw";
const previewSpreadsheetId = "1tCkw89rBVRJjOjjneDbp2MShq8R_2NYah4imdX6-8Ug";
const previewSqlHosts = new Set([
  "ep-shiny-mode-bbsu0bjo.c-15.us-east-1.aws.neon.tech",
  "ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech",
  "ep-dry-snow-bb06sndo.c-15.us-east-1.aws.neon.tech",
  "ep-dry-snow-bb06sndo-pooler.c-15.us-east-1.aws.neon.tech",
]);
const productionSqlHosts = new Set([
  "ep-green-meadow-bcqt6qig.c-16.us-east-1.aws.neon.tech",
  "ep-green-meadow-bcqt6qig-pooler.c-16.us-east-1.aws.neon.tech",
]);

function runtimeEnvironment(): "preview" | "production" {
  const environment = process.env.VERCEL_ENV;
  if (environment === "preview" || environment === "production") return environment;
  throw new Error("Storage safety requires an explicit Preview or Production runtime environment.");
}

export function assertSafeSpreadsheetConfiguration() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) throw new Error("Google Sheets ticket storage is not configured.");
  const environment = runtimeEnvironment();
  if (environment === "preview" && spreadsheetId !== previewSpreadsheetId) {
    throw new Error("Preview Google Sheets storage must use the dedicated synthetic spreadsheet.");
  }
  if (environment === "production" && spreadsheetId !== productionSpreadsheetId) {
    throw new Error("Production Google Sheets storage must use the approved live spreadsheet.");
  }
}

export function assertSafeSqlConfiguration(connectionString: string) {
  let host: string;
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
    host = parsed.hostname;
  } catch {
    throw new Error("Preview SQL storage has an invalid connection URL.");
  }
  // Local development and disposable integration tests may use loopback only.
  // Deployed runtimes set NODE_ENV=production and still require an approved
  // Neon host plus an explicit Vercel environment below.
  const socketHost = parsed.searchParams.get("host");
  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL_ENV && (["localhost", "127.0.0.1", "[::1]"].includes(host) || (!host && socketHost?.startsWith("/")))) {
    if (parsed.searchParams.has("hostaddr") || (socketHost && !socketHost.startsWith("/"))) throw new Error("Local SQL connections cannot use a remote host override.");
    return;
  }
  if (parsed.searchParams.has("host") || parsed.searchParams.has("hostaddr")) throw new Error("Hosted SQL connections cannot use a host override.");
  const environment = runtimeEnvironment();
  const allowedHosts = environment === "preview" ? previewSqlHosts : productionSqlHosts;
  if (!allowedHosts.has(host)) throw new Error(`${environment === "preview" ? "Preview" : "Production"} SQL storage must use the approved Neon endpoint.`);
}

export function requireVerifiedSqlTls(connectionString: string) {
  const parsed = new URL(connectionString);
  const socketHost = parsed.searchParams.get("host");
  if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || (!parsed.hostname && socketHost?.startsWith("/"))) {
    return connectionString;
  }
  parsed.searchParams.set("sslmode", "verify-full");
  return parsed.toString();
}
