import { expect, test } from "@playwright/test";

test("ticket details keep staff controls easy to reach and hide empty attachments", async ({ page }) => {
  await page.goto("/requests/LACC-2026-8F2A7C");
  const staffControls = page.locator('[data-slot="card-title"]').filter({ hasText: "Ticket Details" });
  const description = page.locator('[data-slot="card-title"]').filter({ hasText: "What happened" });

  await expect(staffControls).toBeVisible();
  await expect(description).toBeVisible();
  const staffControlsBox = await staffControls.boundingBox();
  const descriptionBox = await description.boundingBox();
  expect(staffControlsBox).not.toBeNull();
  expect(descriptionBox).not.toBeNull();
  if (test.info().project.name === "mobile") {
    expect(staffControlsBox!.y).toBeLessThan(descriptionBox!.y);
  } else {
    expect(staffControlsBox!.x).toBeGreaterThan(descriptionBox!.x);
  }
  await expect(page.getByText("Attachments", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No files attached.")).toHaveCount(0);
});
