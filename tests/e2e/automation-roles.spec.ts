import { expect, test } from "@playwright/test";

test("local roles preserve ticketing and enforce submission, approval and simulation ownership", async ({
  browser,
}) => {
  const technician = await browser.newPage();
  const admin = await browser.newPage();
  const superAdmin = await browser.newPage();
  await technician.goto("http://localhost:3111/automation");
  await expect(technician.getByRole("heading", { name: "Automation", exact: true })).toBeVisible();
  await expect(technician.getByRole("button", { name: "Submit request" })).toHaveCount(0);
  const denied = await technician.request.post("http://localhost:3111/api/automation/jobs", {
    headers: { Origin: "http://localhost:3111", "Idempotency-Key": "forbidden-technician" },
    data: { jobType: "EXCHANGE_MAILBOX_ENABLE", parameters: { userPrincipalName: "synthetic@example.invalid" } },
  });
  expect(denied.status()).toBe(403);
  await technician.getByRole("link", { name: "All tickets", exact: true }).click();
  await expect(technician.getByText("Laptop cannot connect to Wi-Fi")).toBeVisible();
  await expect(technician.getByRole("link", { name: "Equipment agreements", exact: true })).toBeVisible();
  await admin.goto("http://localhost:3112/automation");
  await admin.getByLabel("Given name", { exact: true }).fill("Synthetic");
  await admin.getByLabel("Surname", { exact: true }).fill("Test");
  await admin.getByLabel("Account name", { exact: true }).fill("synthetic.test");
  await admin.getByLabel("User principal name", { exact: true }).fill("synthetic.test@example.invalid");
  let loseFirstResponse = true;
  await admin.route("**/api/automation/jobs", async (route) => {
    if (route.request().method() === "POST" && loseFirstResponse) {
      loseFirstResponse = false;
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await admin.getByRole("button", { name: "Submit request" }).click();
  await expect(admin.getByRole("alert").filter({ hasText: /fetch/i })).toBeVisible();
  const replay = admin.waitForResponse(
    (response) => response.url().endsWith("/api/automation/jobs") && response.request().method() === "POST",
  );
  await admin.getByRole("button", { name: "Submit request" }).click();
  expect((await replay).status()).toBe(200);
  await expect(admin.getByRole("status")).toContainText("PENDING_APPROVAL");
  const status = await admin.getByRole("status").innerText();
  const jobId = status.match(/[0-9a-f-]{36}/i)?.[0];
  expect(jobId).toBeTruthy();
  const selfDecision = await admin.request.post(`http://localhost:3112/api/automation/jobs/${jobId}/decision`, {
    headers: { Origin: "http://localhost:3112" },
    data: { decision: "APPROVED" },
  });
  expect(selfDecision.status()).toBe(403);
  await superAdmin.goto("http://localhost:3113/automation");
  await expect(superAdmin.getByText("Provisioning approvals", { exact: true })).toBeVisible();
  const job = superAdmin.locator("article").filter({ hasText: "synthetic.test@example.invalid" });
  await job.getByRole("button", { name: "Approve onboarding", exact: true }).click();
  await expect
    .poll(
      async () => {
        const response = await admin.request.get(`http://localhost:3112/api/automation/jobs/${jobId}`);
        return (await response.json()).status;
      },
      { timeout: 60_000 },
    )
    .toBe("COMPLETED");
  const completed = await admin.request.get(`http://localhost:3112/api/automation/jobs/${jobId}`);
  expect((await completed.json()).executionMode).toBe("SIMULATION_ONLY");
  await superAdmin.goto("http://localhost:3113/admin");
  await expect(superAdmin.getByRole("heading", { name: "System health", exact: true })).toBeVisible();
  await Promise.all([technician.close(), admin.close(), superAdmin.close()]);
});
