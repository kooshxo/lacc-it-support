import "server-only";
import { z } from "zod";
import { database } from "@/lib/sql/client";

const plainText = z.string().max(50_000);
const sectionId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const infrastructureBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("paragraph"), text: plainText }),
  z.object({
    type: z.literal("heading"),
    text: z.string().min(1).max(200),
    level: z.union([z.literal(2), z.literal(3)]),
  }),
  z.object({
    type: z.literal("callout"),
    label: z.string().min(1).max(80),
    tone: z.enum(["info", "review", "security"]),
    text: plainText,
  }),
  z.object({
    type: z.literal("table"),
    caption: z.string().max(200).optional(),
    headers: z.array(z.string().max(200)).min(1).max(20),
    rows: z
      .array(
        z.object({
          id: z
            .string()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .optional(),
          cells: z.array(plainText).max(20),
        }),
      )
      .max(500),
  }),
  z.object({
    type: z.literal("diagram"),
    direction: z.enum(["horizontal", "vertical"]),
    nodes: z
      .array(
        z.object({
          id: sectionId,
          label: z.string().min(1).max(160),
          hostAnchor: z
            .string()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .optional(),
        }),
      )
      .min(1)
      .max(30),
    edges: z.array(z.object({ from: sectionId, to: sectionId, label: z.string().max(160).optional() })).max(60),
  }),
  z.object({
    type: z.literal("references"),
    links: z
      .array(
        z.object({
          sectionId,
          label: z.string().min(1).max(160),
          anchor: z
            .string()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .optional(),
        }),
      )
      .max(30),
  }),
]);

const contentSchema = z.object({ blocks: z.array(infrastructureBlock).max(300) });

export type InfrastructureBlock = z.infer<typeof infrastructureBlock>;
export type InfrastructureSection = {
  id: string;
  order: number;
  category: string;
  title: string;
  evidenceLabel: "Observed" | "Reported" | "Inferred" | "Unknown" | "Mixed";
  sourceIds: string[];
  observedAt: Date | null;
  blocks: InfrastructureBlock[];
};

export type InfrastructureDocumentSet = {
  version: number;
  author: string;
  source: string;
  reviewedAt: Date | string;
  sections: InfrastructureSection[];
};

export function parseInfrastructureBlocks(content: unknown): InfrastructureBlock[] {
  return contentSchema.parse(content).blocks;
}

type SectionRow = {
  version: number;
  author: string;
  source: string;
  reviewed_at: Date | string;
  section_id: string;
  section_order: number;
  category: string;
  title: string;
  evidence_label: InfrastructureSection["evidenceLabel"];
  source_ids: string[];
  observed_at: Date | null;
  content: unknown;
};

export async function getInfrastructureDocumentSet(): Promise<InfrastructureDocumentSet | null> {
  const { rows } = await database().query<SectionRow>(
    `SELECT sets.version, sets.author, sets.source, sets.reviewed_at,
            sections.section_id, sections.section_order, sections.category,
            sections.title, sections.evidence_label, sections.source_ids,
            sections.observed_at, sections.content
       FROM infrastructure_document_sets sets
       JOIN infrastructure_sections sections ON sections.document_set_id = sets.id
      WHERE sets.status = 'PUBLISHED'
      ORDER BY sections.section_order`,
  );
  const first = rows[0];
  if (!first) return null;

  return {
    version: first.version,
    author: first.author,
    source: first.source,
    reviewedAt: first.reviewed_at,
    sections: rows.map((row) => ({
      id: sectionId.parse(row.section_id),
      order: row.section_order,
      category: z.string().min(1).max(100).parse(row.category),
      title: z.string().min(1).max(200).parse(row.title),
      evidenceLabel: z.enum(["Observed", "Reported", "Inferred", "Unknown", "Mixed"]).parse(row.evidence_label),
      sourceIds: z.array(z.string().max(40)).max(20).parse(row.source_ids),
      observedAt: row.observed_at,
      blocks: parseInfrastructureBlocks(row.content),
    })),
  };
}

export function searchInfrastructureSections(
  sections: InfrastructureSection[],
  query: string,
): InfrastructureSection[] {
  const term = query.trim().slice(0, 120).toLowerCase();
  if (!term) return sections;
  return sections.filter((section) =>
    `${section.title} ${section.category} ${section.evidenceLabel} ${section.sourceIds.join(" ")} ${JSON.stringify(section.blocks)}`
      .toLowerCase()
      .includes(term),
  );
}
