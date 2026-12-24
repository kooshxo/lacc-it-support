import { expect, test } from "@playwright/test";

const pendingApproval = {
  id: "00000000-0000-4000-8000-000000000123",
  jobType: "EMPLOYEE_ONBOARDING",
  status: "PENDING_APPROVAL",
  attemptCount: 0,
  createdAt: "2026-12-05T15:00:00.000Z",
  executionMode: "SIMULATION_ONLY",
  operationResults: [],
  requesterId: "00000000-0000-4000-8000-000000000456",
  requesterEmail: "requester@example.invalid",
  requesterDisplayName: "Synthetic Requester",
  payload: {
    employee: {
      givenName: "Casey",
      surname: "Preview",
      displayName: "Casey Preview",
      samAccountName: "cpreview",
      userPrincipalName: "cpreview@example.invalid",
      email: "cpreview@example.invalid",
      department: "Programs",
      title: "Coordinator",
    },
    createAdAccount: true,
    createMailbox: true,
    createCardholder: false,
    printBadge: false,
    securityGroups: ["Programs Staff"],
    permissions: ["Shared mailbox: programs@example.invalid"],
  },
};

test("local roles preserve ticketing and authorize operations independently in Simulation", async ({ browser }) => {
  const technician = await browser.newPage();
  const admin = await browser.newPage();
  const superAdmin = await browser.newPage();
  await technician.goto("http://localhost:3111/automation");
  await expect(technician.getByRole("heading", { name: "Provisioning and approvals", exact: true })).toBeVisible();
  await expect(technician.getByRole("button", { name: "Submit request" })).toBeVisible();
  await expect(technician.getByLabel("Request type").locator("option")).toHaveText([
    "Employee onboarding",
    "Create ID Flow cardholder",
    "Print badge",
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
  await expect(admin.getByLabel("Suggested username")).toHaveValue("tests");
  await expect(admin.getByLabel("LACC work email")).toHaveValue("stest@thelatincenter.org");
  await expect(admin.getByLabel("User principal name")).toHaveValue("stest@example.invalid");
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
  await expect(admin.getByText("Queued for worker", { exact: true })).toBeVisible();
  const jobId = await admin.getByLabel("Request ID").inputValue();
  expect(jobId).toBeTruthy();
  const selfDecision = await admin.request.post(`http://localhost:3112/api/automation/jobs/${jobId}/decision`, {
    headers: { Origin: "http://localhost:3112" },
    data: { decision: "APPROVED" },
  });
  expect(selfDecision.status()).toBe(403);
  await superAdmin.goto("http://localhost:3113/automation");
  await expect(superAdmin.getByRole("heading", { name: "Approval requests", exact: true })).toBeVisible();
  await expect(superAdmin.getByRole("heading", { name: "Authorized application users", exact: true })).toBeVisible();
  await expect(superAdmin.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
  await expect(superAdmin.locator("article").filter({ hasText: "stest@example.invalid" })).toHaveCount(0);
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
  await expect(admin.getByLabel("LACC work email")).toHaveValue("synthetic.hire@example.invalid");
  await expect(admin.getByLabel("Suggested username")).toHaveValue("hires");
  await expect(admin.getByLabel("User principal name")).toHaveValue("synthetic.hire@example.invalid");
  await expect(admin.getByLabel("User principal name")).toHaveAttribute("readonly", "");
  await expect(admin.getByText("Reusing the email address from the existing onboarding request.")).toBeVisible();
  await admin.getByLabel("Department").fill("Programs");
  await admin.getByLabel("Job title").fill("Coordinator");
  await admin.getByRole("button", { name: "Submit request" }).click();
  await expect(admin.getByText("Queued for worker", { exact: true })).toBeVisible();
  await expect
    .poll(
      async () => {
        await admin.goto("http://localhost:3112/it/onboarding");
        return await admin
          .locator("article")
          .filter({ hasText: "Synthetic Hire" })
          .getByRole("heading", { name: "Provisioning progress: Completed" })
          .count();
      },
      { timeout: 60_000 },
    )
    .toBe(1);
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "Active Directory account: Completed",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "Exchange mailbox: Completed",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "ID Flow cardholder: Completed",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText(
    "Badge printing: Completed",
  );
  await expect(admin.locator("article").filter({ hasText: "Synthetic Hire" })).toContainText("SIMULATION ONLY");
  await Promise.all([admin.close(), superAdmin.close()]);
});

test("an existing onboarding request keeps its email as the read-only UPN", async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto("http://localhost:3113/it/onboarding");
  const request = page.locator("article").filter({ hasText: "Synthetic Hire" });
  await request.getByRole("link", { name: "Start simulated provisioning" }).click();
  await expect(page.getByLabel("LACC work email")).toHaveValue("synthetic.hire@example.invalid");
  await expect(page.getByLabel("User principal name")).toHaveValue("synthetic.hire@example.invalid");
  await expect(page.getByLabel("User principal name")).toHaveAttribute("readonly", "");
  await expect(page.getByText("Reusing the email address from the existing onboarding request.")).toBeVisible();
  await page.close();
});

test("a Super Admin directly queues their own non-destructive request", async ({ browser }) => {
  const superAdmin = await browser.newPage();
  await superAdmin.goto("http://localhost:3113/automation");
  await superAdmin.getByLabel("Given name", { exact: true }).fill("Self");
  await superAdmin.getByLabel("Surname", { exact: true }).fill("Approval Check");
  await expect(superAdmin.getByLabel("Suggested username")).toHaveValue("checks");
  await expect(superAdmin.getByLabel("User principal name")).toHaveValue("sapproval@example.invalid");
  await superAdmin.getByRole("button", { name: "Submit request", exact: true }).click();
  await expect(superAdmin.getByText("Queued for worker", { exact: true })).toBeVisible();
  await superAdmin.reload();

  const ownRequest = superAdmin.locator("article").filter({ hasText: "sapproval@example.invalid" });
  await expect(ownRequest).toHaveCount(0);
  await superAdmin.close();
});

test("onboarding suggests account identifiers from the full employee name", async ({ browser }) => {
  const page = await browser.newPage();
  let submittedPayload: Record<string, unknown> | null = null;
  const jobStatus = {
    id: "00000000-0000-4000-8000-000000000987",
    jobType: "EMPLOYEE_ONBOARDING",
    status: "QUEUED",
    attemptCount: 0,
    createdAt: "2026-12-07T15:00:00.000Z",
    executionMode: "SIMULATION_ONLY",
    operationResults: [],
  };
  await page.route("**/api/automation/jobs", async (route) => {
    if (route.request().method() === "POST") {
      submittedPayload = route.request().postDataJSON();
      await route.fulfill({ status: 201, json: jobStatus });
      return;
    }
    await route.continue();
  });
  await page.route("**/api/automation/jobs/*", async (route) => {
    await route.fulfill({ json: jobStatus });
  });
  await page.goto("http://localhost:3113/automation");
  await page.getByLabel("Given name", { exact: true }).fill("Jonathan");
  await page.getByLabel("Surname", { exact: true }).fill("Moratin de la Cruz");
  await expect(page.getByLabel("Suggested username")).toHaveValue("moratinj");
  await expect(page.getByLabel("LACC work email")).toHaveValue("jmoratin@thelatincenter.org");
  await expect(page.getByLabel("User principal name")).toHaveValue("jmoratin@example.invalid");
  await expect(page.getByLabel(/employee id/i)).toHaveCount(0);
  await page.getByLabel("Suggested username").fill("moratinj2");
  await expect(page.getByLabel("Suggested username")).toHaveValue("moratinj2");
  await expect(page.getByLabel("Department")).toHaveAttribute("placeholder", "Human Resources");
  await expect(page.getByLabel("Job title")).toHaveAttribute("placeholder", "Administrative Assistant");
  await page.getByLabel("Suggested username").fill("moratinj2");
  await page.getByRole("button", { name: "Submit request", exact: true }).click();
  await expect(page.getByText("Queued for worker", { exact: true })).toBeVisible();
  expect(submittedPayload).toMatchObject({
    jobType: "EMPLOYEE_ONBOARDING",
    parameters: {
      employee: {
        givenName: "Jonathan",
        surname: "Moratin de la Cruz",
        displayName: "Jonathan Moratin de la Cruz",
        samAccountName: "moratinj2",
        userPrincipalName: "jmoratin@example.invalid",
        email: "jmoratin@thelatincenter.org",
      },
    },
  });
  expect(JSON.stringify(submittedPayload)).not.toContain("employeeId");
  await page.close();
});

test("approval details are readable on desktop and mobile without raw JSON as the default", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route("http://localhost:3113/api/automation/jobs", async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ json: [pendingApproval] });
    else await route.continue();
  });
  await page.goto("http://localhost:3113/automation");
  const approval = page.locator("article").filter({ hasText: "Casey Preview" });
  await expect(approval.getByRole("heading", { name: "Employee onboarding" })).toBeVisible();
  await expect(approval.getByText("Waiting for approval")).toBeVisible();
  await expect(approval.getByText("Programs Staff", { exact: true })).toBeVisible();
  await expect(approval.getByText("Shared mailbox: programs@example.invalid", { exact: true })).toBeVisible();
  await expect(approval.getByText("Create Active Directory account", { exact: true })).toBeVisible();
  await expect(approval.getByText("Enable Exchange mailbox", { exact: true })).toBeVisible();
  await expect(approval.getByRole("button", { name: "Approve request" })).toBeEnabled();
  await expect(approval.getByRole("button", { name: "Reject request" })).toBeEnabled();
  await expect(approval.locator("details").first()).not.toHaveAttribute("open", "");
  await expect(approval.locator("pre")).toBeHidden();

  for (const width of [390, 375]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(approval.getByRole("button", { name: "Approve request" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation" }).getByText("Provisioning & approvals"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close navigation", exact: true }).click();
  }
  await page.close();
});
