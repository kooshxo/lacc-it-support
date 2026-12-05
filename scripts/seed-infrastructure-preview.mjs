import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewHosts = new Set([
  "ep-shiny-mode-bbsu0bjo.c-15.us-east-1.aws.neon.tech",
  "ep-shiny-mode-bbsu0bjo-pooler.c-15.us-east-1.aws.neon.tech",
  "ep-dry-snow-bb06sndo.c-15.us-east-1.aws.neon.tech",
  "ep-dry-snow-bb06sndo-pooler.c-15.us-east-1.aws.neon.tech",
]);

if (process.env.VERCEL_ENV !== "preview" || process.env.INFRASTRUCTURE_SEED_SYNTHETIC !== "true") {
  throw new Error("Synthetic documentation seeding requires the explicit Preview environment and seed flag.");
}

const connectionString =
  process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL ?? process.env.LACCPREVIEW_DATABASE_URL;
if (!connectionString) throw new Error("An approved Preview database connection is required.");
const databaseUrl = new URL(connectionString);
if (
  !previewHosts.has(databaseUrl.hostname) ||
  databaseUrl.searchParams.has("host") ||
  databaseUrl.searchParams.has("hostaddr")
) {
  throw new Error("Synthetic documentation seeding requires an approved isolated Preview database endpoint.");
}

const fixture = JSON.parse(await readFile(path.join(root, "tests/fixtures/infrastructure-preview.json"), "utf8"));
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });

try {
  const schemaExists = await pool.query("SELECT to_regclass('public.infrastructure_document_sets') AS table_name");
  if (!schemaExists.rows[0].table_name) {
    await pool.query(await readFile(path.join(root, "db/migrations/0004_infrastructure_documents.sql"), "utf8"));
  }

  await pool.query("BEGIN");
  try {
    await pool.query("LOCK TABLE infrastructure_document_sets IN SHARE ROW EXCLUSIVE MODE");
    const current = await pool.query("SELECT source FROM infrastructure_document_sets WHERE status='PUBLISHED'");
    if (current.rows.length) {
      if (current.rows[0].source !== fixture.source) {
        throw new Error(
          "The Preview database already contains a non-synthetic published document set; refusing to change it.",
        );
      }
      await pool.query("ROLLBACK");
      console.log("Synthetic Preview documentation is already published.");
    } else {
      const nextVersion = await pool.query(
        "SELECT COALESCE(max(version),0)+1 AS version FROM infrastructure_document_sets",
      );
      const setId = (
        await pool.query(
          "INSERT INTO infrastructure_document_sets (version,status,author,source,reviewed_at) VALUES ($1,'STAGED',$2,$3,$4) RETURNING id",
          [nextVersion.rows[0].version, fixture.author, fixture.source, fixture.reviewedAt],
        )
      ).rows[0].id;

      for (const section of fixture.sections) {
        await pool.query(
          "INSERT INTO infrastructure_sections (document_set_id,section_id,section_order,category,title,evidence_label,source_ids,observed_at,content) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            setId,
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
        "UPDATE infrastructure_document_sets SET status='PUBLISHED',published_by='Synthetic Preview seed',published_at=now() WHERE id=$1",
        [setId],
      );
      await pool.query("COMMIT");
      console.log(`Published ${fixture.sections.length} synthetic Preview sections.`);
    }
  } catch (error) {
    await pool.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
} finally {
  await pool.end();
}
