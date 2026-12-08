import { expect, test } from "@playwright/test";

test("Super Admin toolkit section fits mobile and desktop widths", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:3113/infrastructure");
  await expect(page.getByRole("heading", { name: "Shared IT administration toolkit" })).toBeVisible();
  await expect(page.getByText("No verified Preview release is configured.")).toBeVisible();

  await page.route("**/api/infrastructure/toolkit", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        version: "1.0.0",
        sha256: "a".repeat(64),
        size: 1200,
        platforms: ["Windows PowerShell 5.1", "PowerShell 7.4+ on Windows/macOS/Linux"],
        publishedAt: "2026-12-08T12:00:00Z",
        documentationUrl: "https://github.com/private/docs",
        downloadPath: "/api/infrastructure/toolkit/download?version=1.0.0",
      }),
    }),
  );
  await page.route("**/api/infrastructure/toolkit/documentation?**", (route) =>
    route.fulfill({
      contentType: "text/markdown; charset=utf-8",
      body: `# LACC shared IT administration toolkit\n\n${"A".repeat(500)}\n\n| Get-LaccSessions | PowerShell 5.1+ | read only |`,
    }),
  );
  await page.route("**/api/infrastructure/toolkit/download?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/zip",
      headers: { "content-disposition": 'attachment; filename="LACC.ITToolkit_1.0.0.zip"' },
      body: "synthetic package",
    }),
  );
  await page.reload();
  await page.getByText("Version 1.0.0").waitFor();
  const installCommand = await page.getByRole("heading", { name: "Install" }).locator("xpath=following-sibling::pre").first().innerText();
  expect(installCommand.indexOf("Get-FileHash")).toBeGreaterThanOrEqual(0);
  expect(installCommand.indexOf("Get-FileHash")).toBeLessThan(installCommand.indexOf("Expand-Archive"));
  await page.getByText("Command reference: all 54 commands").click();
  await expect(page.getByText("Get-LaccSessions", { exact: false })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download verified package" }).click();
  expect((await downloadPromise).suggestedFilename()).toBe("LACC.ITToolkit_1.0.0.zip");

  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
      sectionWidth: document.querySelector("#shared-toolkit")?.getBoundingClientRect().width ?? 0,
    }));
    expect(layout.pageWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(layout.viewport);
    expect(layout.sectionWidth, `toolkit section is hidden at ${width}px`).toBeGreaterThan(0);
  }
});
