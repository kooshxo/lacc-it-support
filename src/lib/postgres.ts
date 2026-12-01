import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

const globalPostgres = globalThis as typeof globalThis & { laccPostgresPool?: Pool };

export function getPool() {
  const connectionString =
    process.env.DATABASE_URL ||
    (process.env.VERCEL_ENV === "preview" ? process.env.LACCPREVIEW_DATABASE_URL : undefined);
  if (!connectionString) throw new Error("The automation database is not configured.");
  if (!globalPostgres.laccPostgresPool) {
    const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 });
    attachDatabasePool(pool);
    globalPostgres.laccPostgresPool = pool;
  }
  return globalPostgres.laccPostgresPool;
}
