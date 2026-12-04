import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TicketAttachments } from "@/components/ticket-attachments";

describe("ticket attachments", () => {
  it("hides the attachment section when a ticket has no files", () => {
    const html = renderToStaticMarkup(createElement(TicketAttachments, { ticketNumber: "LACC-1", attachments: [] }));

    expect(html).toBe("");
  });

  it("shows attached files when they exist", () => {
    const html = renderToStaticMarkup(createElement(TicketAttachments, {
      ticketNumber: "LACC-1",
      attachments: [{ attachmentUid: "file-1", operationUid: "op-1", ticketUid: "ticket-1", filename: "photo.jpg", storageReference: "file-1", mimeType: "image/jpeg", size: 1024, uploadedBy: "staff-1", uploadedAt: "2026-12-04T12:00:00.000Z" }],
    }));

    expect(html).toContain("Attachments");
    expect(html).toContain("photo.jpg");
  });
});
