import { expect, test } from "@playwright/test";

test("local roles preserve ticketing and authorize operations independently in Simulation", async ({ browser }) => {
  const technician = await browser.newPage();
  const admin = await browser.newPage();
  const superAdmin = await browser.newPage();
  await technician.goto("http://localhost:3111/automation");
  await expect(technician.getByRole("heading", { name: "Automation", exact: true })).toBeVisible();
  await expect(technician.getByRole("button", { name: "Submit request" })).toBeVisible();
  await expect(technician.getByLabel("Operation").locator("option")).toHaveText([
    "Employee onboarding",
    "Cardholder",
    "Badge print",
  ]);
  const denied = await technician.request.post("http://localhost:3111/api/automation/jobs", {
    headers: { Origin: "http://localhost:3111", "Idempotency-Key": "forbidden-technician" },
    data: { jobType: "EXCHANGE_MAILBOX_ENABLE", parameters: { userPrincipalName: "synthetic@example.invalid" } },
  });
  expect(denied.status()).toBe(403);
  const cardholder = await technician.request.post("http://localhost:3111/api/automation/jobs", {
    headers: { Origin: "http://localhost:3111", "Idempotency-Key": "technician-idflow" },
    data: {
      jobType: "IDFLOW_CARDHOLDER_CREATE",
      parameters: { staffName: "Synthetic Technician", department: "QA", title: "Test" },
    },
  });
  expect(cardholder.status()).toBe(201);
  expect((await cardholder.json()).status).toBe("QUEUED");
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
  await expect(admin.getByRole("status")).toContainText("QUEUED");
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
  await expect(superAdmin.locator("article").filter({ hasText: "synthetic.test@example.invalid" })).toHaveCount(0);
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

test("existing New Hire Setup reuses employee details and shows simulated operation results", async ({ browser }) => {
  const admin = await browser.newPage();
  const superAdmin = await browser.newPage();
  await admin.goto("http://localhost:3112/it/onboarding");
  const request = admin.locator("article").filter({ hasText: "Synthetic Hire" });
  await expect(request.getByText("synthetic.hire@example.invalid")).toBeVisible();
  await request.getByRole("link", { name: "Start simulated provisioning" }).click();
  await expect(admin.getByLabel("Given name")).toHaveValue("Synthetic");
  await expect(admin.getByLabel("Surname")).toHaveValue("Hire");
  await expect(admin.getByLabel("User principal name")).toHaveValue("synthetic.hire@example.invalid");
  await admin.getByLabel("Account name").fill("synthetic.hire");
  await admin.getByLabel("Department").fill("Programs");
  await admin.getByLabel("Job title").fill("Coordinator");
  await admin.getByRole("button", { name: "Submit request" }).click();
  await expect(admin.getByRole("status")).toContainText("QUEUED");
  await expect
    .poll(
      async () => {
        await admin.goto("http://localhost:3112/it/onboarding");
        return await admin
          .locator("article")
          .filter({ hasText: "Synthetic Hire" })
          .getByRole("heading", { name: /Provisioning: COMPLETED/ })
          .count();
      },
      { timeout: 60_000 },
    )
    .toBe(1);
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText("ad-account: COMPLETED");
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "exchange-mailbox: COMPLETED",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "idflow-cardholder: COMPLETED",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "idflow-badge-print: COMPLETED",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText("SIMULATION ONLY");
  await Promise.all([admin.close(), superAdmin.close()]);
});

test("a Super Admin directly queues their own non-destructive request", async ({ browser }) => {
  const superAdmin = await browser.newPage();
  await superAdmin.goto("http://localhost:3113/automation");
  await superAdmin.getByLabel("Given name", { exact: true }).fill("Self");
  await superAdmin.getByLabel("Surname", { exact: true }).fill("Approval Check");
  await superAdmin.getByLabel("Account name", { exact: true }).fill("self-approval-check");
  await superAdmin.getByLabel("User principal name", { exact: true }).fill("self-approval-check@example.invalid");
  await superAdmin.getByRole("button", { name: "Submit request", exact: true }).click();
  await expect(superAdmin.getByRole("status")).toContainText("QUEUED");
  await superAdmin.reload();

  const ownRequest = superAdmin.locator("article").filter({ hasText: "self-approval-check@example.invalid" });
  await expect(ownRequest).toHaveCount(0);
  await superAdmin.close();
});
