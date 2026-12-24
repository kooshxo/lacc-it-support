import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getPool } from "@/lib/postgres";

const pool = getPool();
const setId = randomUUID();

describe("infrastructure document version constraints", () => {
  it("keeps staged content immutable for reviewed publication", async () => {
    const version = await pool.query<{ version: number }>(
      "SELECT COALESCE(max(version), 0) + 1 AS version FROM infrastructure_document_sets",
    );
    await pool.query(
      "INSERT INTO infrastructure_document_sets (id,version,status,author,source,reviewed_at) VALUES ($1,$2,'STAGED','Synthetic reviewer','Synthetic integration fixture',CURRENT_DATE)",
      [setId, version.rows[0].version],
    );
    await pool.query(
      "INSERT INTO infrastructure_sections (document_set_id,section_id,section_order,category,title,evidence_label,source_ids,content) VALUES ($1,'synthetic-section',0,'Synthetic','Synthetic section','Unknown',ARRAY['PREVIEW'],'{\"blocks\":[{\"type\":\"paragraph\",\"text\":\"Synthetic content\"}]}'::jsonb)",
      [setId],
    );

    await expect(
      pool.query("UPDATE infrastructure_sections SET title='Changed' WHERE document_set_id=$1", [setId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("immutable") });
    await expect(
      pool.query("DELETE FROM infrastructure_sections WHERE document_set_id=$1", [setId]),
    ).rejects.toMatchObject({
      message: expect.stringContaining("immutable"),
    });
    await expect(
      pool.query("UPDATE infrastructure_document_sets SET author='Changed' WHERE id=$1", [setId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("immutable") });

    await pool.query(
      "UPDATE infrastructure_document_sets SET status='PUBLISHED',published_by='Synthetic reviewer',published_at=now() WHERE id=$1",
      [setId],
    );
    await expect(
      pool.query(
        "INSERT INTO infrastructure_sections (document_set_id,section_id,section_order,category,title,evidence_label,source_ids,content) VALUES ($1,'late-section',1,'Synthetic','Late section','Unknown',ARRAY['PREVIEW'],'{\"blocks\":[]}'::jsonb)",
        [setId],
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("must belong to a staged version") });
    await expect(pool.query("DELETE FROM infrastructure_document_sets WHERE id=$1", [setId])).rejects.toMatchObject({
      message: expect.stringContaining("cannot be deleted"),
    });
    await pool.query("UPDATE infrastructure_document_sets SET status='RETIRED' WHERE id=$1", [setId]);
    await expect(
      pool.query("UPDATE infrastructure_document_sets SET status='PUBLISHED' WHERE id=$1", [setId]),
    ).rejects.toMatchObject({ message: expect.stringContaining("immutable") });
  });
});
