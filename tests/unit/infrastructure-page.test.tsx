import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getInfrastructureDocumentSet } = vi.hoisted(() => ({ getInfrastructureDocumentSet: vi.fn() }));

vi.mock("@/lib/authz", () => ({
  requireAdmin: async () => ({ role: "SUPER_ADMIN" }),
}));

vi.mock("@/lib/infrastructure-content", () => ({
  getInfrastructureDocumentSet,
  searchInfrastructureSections: (sections: unknown[]) => sections,
}));

vi.mock("@/components/infrastructure-toolkit", () => ({
  InfrastructureToolkit: () => createElement("section", null, "Toolkit acceptance section"),
}));

import InfrastructurePage from "@/app/(portal)/infrastructure/page";

describe("infrastructure page", () => {
  beforeEach(() => {
    getInfrastructureDocumentSet.mockReset();
  });

  it("keeps the Super Admin toolkit available when the handbook store is unavailable", async () => {
    getInfrastructureDocumentSet.mockRejectedValue(new Error("handbook database unavailable"));

    const page = await InfrastructurePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);

    expect(html).toContain("The restricted handbook content is unavailable.");
    expect(html).toContain("Toolkit acceptance section");
  });
});
