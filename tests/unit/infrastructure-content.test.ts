import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseInfrastructureBlocks,
  searchInfrastructureSections,
  type InfrastructureSection,
} from "@/lib/infrastructure-content";

const sections: InfrastructureSection[] = [
  {
    id: "synthetic-topology",
    order: 1,
    category: "Architecture",
    title: "Synthetic topology",
    evidenceLabel: "Observed",
    sourceIds: ["PREVIEW"],
    observedAt: null,
    blocks: [{ type: "paragraph", text: "PREVIEW-HOST-01 links to PREVIEW-APP-01 in this synthetic example." }],
  },
  {
    id: "synthetic-recovery",
    order: 2,
    category: "Operations",
    title: "Synthetic recovery notes",
    evidenceLabel: "Unknown",
    sourceIds: ["PREVIEW"],
    observedAt: null,
    blocks: [
      { type: "callout", label: "For preview only", tone: "info", text: "No real recovery action is described." },
    ],
  },
];

describe("infrastructure document search", () => {
  it("matches terms in section titles, categories, and safe structured content", () => {
    expect(searchInfrastructureSections(sections, "synthetic topology").map(({ id }) => id)).toEqual([
      "synthetic-topology",
    ]);
    expect(searchInfrastructureSections(sections, "PREVIEW-APP-01").map(({ id }) => id)).toEqual([
      "synthetic-topology",
    ]);
    expect(searchInfrastructureSections(sections, "operations").map(({ id }) => id)).toEqual(["synthetic-recovery"]);
  });

  it("returns no content matches for an unmatched query and all sections for a blank query", () => {
    expect(searchInfrastructureSections(sections, "real infrastructure")).toEqual([]);
    expect(searchInfrastructureSections(sections, "   ")).toEqual(sections);
  });
});

describe("infrastructure block validation", () => {
  it("accepts every block in the complete synthetic handbook fixture", () => {
    const fixture = JSON.parse(
      readFileSync(new URL("../fixtures/infrastructure-preview.json", import.meta.url), "utf8"),
    ) as { sections: Array<{ blocks: unknown[] }> };
    const blockTypes = new Set<string>();

    expect(fixture.sections).toHaveLength(16);
    for (const section of fixture.sections) {
      for (const block of parseInfrastructureBlocks({ blocks: section.blocks })) {
        blockTypes.add(block.type);
      }
    }

    expect([...blockTypes].sort()).toEqual(["callout", "diagram", "heading", "paragraph", "references", "table"]);
  });

  it("accepts only supported structured blocks and rejects arbitrary HTML blocks", () => {
    expect(() =>
      parseInfrastructureBlocks({ blocks: [{ type: "html", value: "<script>alert(1)</script>" }] }),
    ).toThrow();
    expect(
      parseInfrastructureBlocks({ blocks: [{ type: "paragraph", text: "<script> is rendered as text." }] }),
    ).toEqual([{ type: "paragraph", text: "<script> is rendered as text." }]);
  });
});
