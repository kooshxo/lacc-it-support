import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/app/(portal)/inventory/actions", () => ({ inventoryAction: vi.fn() }));
import { AgreementTable } from "@/components/agreement-table";
import type { AgreementForm } from "@/lib/sql/agreements";

describe("agreement table timestamps", () => {
  it("renders agreement timestamps in LACC local time", () => {
    const row: AgreementForm & { is_expired: boolean } = {
      id: "synthetic-agreement",
      asset_id: "synthetic-asset",
      person_id: "synthetic-person",
      data: { person_name: "Synthetic Person", person_email: "synthetic@example.invalid", asset_code: "QA-AGREEMENT" },
      terms_version: "synthetic",
      status: "COMPLETED",
      signed_at: "2026-11-18T18:45:19.000Z",
      printed_at: null,
      handed_off_at: null,
      printed_by: null,
      handed_off_by: null,
      revoked_at: null,
      revoked_by: null,
      expires_at: "2026-11-25T18:41:57.000Z",
      created_at: "2026-11-18T18:41:57.000Z",
      updated_at: "2026-11-18T18:45:19.000Z",
      signature_consent: true,
      signature_consent_text: "Synthetic consent",
      signed_pdf_sha256: "a".repeat(64),
      is_expired: false,
    };

    const html = renderToStaticMarkup(createElement(AgreementTable, { rows: [row] }));

    expect(html).toContain("Nov 18, 2026, 1:41 PM");
    expect(html).toContain("Nov 18, 2026, 1:45 PM");
  });
});
