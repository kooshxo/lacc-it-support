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
      body: `# LACC shared IT administration toolkit\n\nThe **private** release guide.\n\n## Install and update\n\n\`\`\`powershell\n$version = '1.0.0'\n\`\`\`\n\n## Command reference\n\n| Command and syntax | Example | Prerequisites and permission | Side effects |\n| --- | --- | --- | --- |\n| \`Get-LaccSessions\` | \`Get-LaccSessions\` | PowerShell 5.1+; toolkit user | Lists this shell's existing sessions. |\n| \`Connect-LaccDC -ComputerName <host>\` | \`Connect-LaccDC -ComputerName 'dc.example.invalid'\` | Approved Windows host; delegated remoting rights | Reuses or opens a session after a secure prompt. |\n| \`Get-LaccAdDomain\` | \`Get-LaccAdDomain\` | Directory read rights | Reads domain metadata. |\n| \`Find-LaccMailbox -Identity <identity> -Session <session>\` | \`Find-LaccMailbox -Identity 'synthetic.user' -Session $exchange\` | Exchange session and read RBAC | Reads mailbox metadata. |\n| \`Invoke-LaccVerifyPortal -RepositoryRoot <path>\` | \`Invoke-LaccVerifyPortal -RepositoryRoot '/work/portal'\` | pnpm and repository dependencies | Writes normal local build outputs. |\n| \`Get-LaccSoftwareInfo [-Name <tool[]>]\` | \`Get-LaccSoftwareInfo -Name PowerShell,git\` | Supported workstation | Reads local versions and paths. |`,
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
  const installCommand = await page.getByTestId("toolkit-install-install").locator("pre code").innerText();
  expect(installCommand.indexOf("Get-FileHash")).toBeGreaterThanOrEqual(0);
  expect(installCommand.indexOf("Get-FileHash")).toBeLessThan(installCommand.indexOf("Expand-Archive"));
  await page.getByText("Release guide", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "LACC shared IT administration toolkit" })).toBeVisible();
  await expect(page.getByText("The private release guide.")).toBeVisible();
  await expect(page.getByText(/^# LACC shared IT administration toolkit$/)).toHaveCount(0);
  await expect(page.getByText("Install and update", { exact: true })).toBeVisible();
  await expect(page.locator(".toolkit-installation")).toHaveCount(1);
  const installationLayout = await page.locator(".toolkit-installation").evaluate((container) => ({
    whiteSpace: Array.from(container.querySelectorAll("pre")).map((pre) => getComputedStyle(pre).whiteSpace),
    cardWidths: Array.from(container.children).map((card) => (card as HTMLElement).getBoundingClientRect().width),
    containerWidth: container.getBoundingClientRect().width,
  }));
  expect(installationLayout.whiteSpace).toEqual(["pre-wrap", "pre-wrap", "pre-wrap"]);
  expect(installationLayout.cardWidths.every((width) => width === installationLayout.containerWidth)).toBe(true);
  await expect(page.getByRole("heading", { name: "Command reference" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sessions and connections" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Active Directory" })).toBeVisible();
  const sessionCommand = page
    .locator("details")
    .filter({ has: page.locator("summary code").filter({ hasText: "Get-LaccSessions" }) })
    .last();
  await expect(sessionCommand.locator("summary code")).toBeVisible();
  await sessionCommand.locator("summary").click();
  await expect(sessionCommand.getByRole("heading", { name: "Syntax" })).toBeVisible();
  await expect(sessionCommand.getByRole("heading", { name: "Example" })).toBeVisible();
  await expect(sessionCommand.getByRole("heading", { name: "Prerequisites and permissions" })).toBeVisible();
  await expect(sessionCommand.getByRole("heading", { name: "Potential side effects" })).toBeVisible();
  await expect(page.getByText("Command and syntax", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("toolkit-install-install").locator("pre code .hljs-variable").first()).toHaveText(
    "$version",
  );
  const copyButton = page.getByRole("button", { name: "Copy Install command" });
  await expect(copyButton).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copyButton.click();
  await expect(copyButton).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(installCommand);
  await page.getByLabel("Search 6 commands").fill("mailbox");
  await expect(page.locator("summary code").filter({ hasText: "Find-LaccMailbox" })).toBeVisible();
  await expect(page.locator("summary code").filter({ hasText: "Get-LaccSessions" })).toHaveCount(0);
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
