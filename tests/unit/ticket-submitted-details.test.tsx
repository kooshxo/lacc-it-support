import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TicketSubmittedDetails } from "@/components/ticket-submitted-details";
import type { Ticket } from "@/lib/domain/models";

const ticket = (overrides: Partial<Ticket> = {}): Ticket => ({
  ticketUid: "synthetic",
  ticketNumber: "GS-2",
  operationUid: "",
  requesterUid: "requester",
  requesterEmail: "requester@example.invalid",
  requesterName: "Test Requester",
  subject: "Wi-Fi issue",
  description: "Cannot connect to Wi-Fi",
  category: "Internet / Wi-Fi",
  priority: "P3",
  status: "NEW",
  assigneeUid: "",
  departmentUid: "Operations",
  locationUid: "Main Building",
  assetUid: "",
  impact: "SEVERAL",
  workBlocked: true,
  workaroundAvailable: false,
  createdAt: "2026-12-08T10:00:00.000Z",
  updatedAt: "2026-12-08T10:00:00.000Z",
  resolvedAt: "",
  version: 1,
  ...overrides,
});

describe("ticket submitted details", () => {
  it("groups submitted values and makes phone numbers callable", () => {
    const html = renderToStaticMarkup(
      createElement(TicketSubmittedDetails, {
        ticket: ticket({
          submittedFields: [
            { label: "Phone", value: "+1 (302) 555-0100", section: "contact", link: "tel" },
            { label: "Extension", value: "4321", section: "contact" },
            { label: "Location", value: "Main Building", section: "location" },
            { label: "Requested IT needs", value: "Laptop / Wi-Fi", section: "request" },
            { label: "Existing badge", value: "No", section: "other" },
          ],
        }),
      }),
    );

    expect(html).toContain("Contact information");
    expect(html).toContain('href="tel:+13025550100"');
    expect(html).toContain("Extension");
    expect(html).toContain("Location");
    expect(html).toContain("Requested IT needs");
    expect(html).toContain("Other submitted information");
    expect(html).toContain("Existing badge");
  });

  it("shows only available submitted answers on incomplete historical tickets", () => {
    const html = renderToStaticMarkup(
      createElement(TicketSubmittedDetails, {
        ticket: ticket({
          submittedFields: [{ label: "Full name", value: "Test Requester", section: "contact" }],
        }),
      }),
    );

    expect(html).toContain("Test Requester");
    expect(html).not.toContain("Location");
    expect(html).not.toContain("Phone");
    expect(html).not.toContain("—");
  });

  it("shows structured submission fields when no source-specific field list exists", () => {
    const html = renderToStaticMarkup(
      createElement(TicketSubmittedDetails, { ticket: ticket({ assetUid: "LACC-LT-104" }) }),
    );

    expect(html).toContain("Who is affected");
    expect(html).toContain("Several people");
    expect(html).toContain("Work blocked");
    expect(html).toContain("Temporary workaround available");
    expect(html).toContain("LACC-LT-104");
  });
});
