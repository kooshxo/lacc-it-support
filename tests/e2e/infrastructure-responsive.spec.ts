import { expect, test } from "@playwright/test";

const adminUrl = "http://127.0.0.1:3112/infrastructure";
const technicianUrl = "http://127.0.0.1:3111/infrastructure";

test("infrastructure handbook is available to Admins and denied to Technicians", async ({ browser }) => {
  const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const response = await admin.goto(adminUrl);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["cache-control"]).toContain("no-store");
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  await expect(admin.getByRole("heading", { name: "Infrastructure handbook" })).toBeVisible();
  await expect(admin.getByText(/Synthetic Preview documentation/)).toBeVisible();
  await expect(admin.getByText("Observed Dec 3, 2026, 4:30 PM EST")).toBeVisible();
  await expect(admin.locator("article img")).toHaveCount(0);

  const superAdmin = await browser.newPage();
  await superAdmin.goto("http://127.0.0.1:3113/infrastructure");
  await expect(superAdmin.getByText(/Synthetic Preview documentation/)).toBeVisible();
  await expect(superAdmin.getByRole("heading", { name: "Shared IT administration toolkit" })).toBeVisible();
  await expect(superAdmin.locator("#shared-toolkit")).toBeVisible();
  await expect(superAdmin.getByText("No verified Preview release is configured.")).toBeVisible();

  const regularAdmin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await regularAdmin.goto(adminUrl);
  await expect(regularAdmin.getByRole("heading", { name: "Shared IT administration toolkit" })).toHaveCount(0);
  await regularAdmin.close();

  for (const width of [320, 375, 768, 1280]) {
    await superAdmin.setViewportSize({ width, height: 844 });
    const layout = await superAdmin.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      toolkitWidth: document.querySelector("#shared-toolkit")?.getBoundingClientRect().width ?? 0,
    }));
    expect(layout.scrollWidth, `toolkit page overflows at ${width}px`).toBeLessThanOrEqual(layout.viewport);
    expect(layout.toolkitWidth, `toolkit is hidden at ${width}px`).toBeGreaterThan(0);
  }

  for (const url of [technicianUrl, "http://127.0.0.1:3114/infrastructure"]) {
    const staff = await browser.newPage();
    if (url === technicianUrl) {
      await staff.goto("http://127.0.0.1:3111/it");
      await expect(
        staff
          .getByRole("navigation", { name: "Primary navigation" })
          .getByRole("link", { name: "Infrastructure", exact: true }),
      ).toHaveCount(0);
    }
    await staff.goto(url);
    await expect(staff).toHaveURL(/\/access-denied/);
    await expect(staff.getByRole("heading", { name: "Access unavailable" })).toBeVisible();
    await expect(staff.getByText(/Synthetic Preview documentation/)).toHaveCount(0);
    await staff.close();
  }

  const anonymous = await browser.newPage();
  await anonymous.goto("http://127.0.0.1:3115/infrastructure");
  await expect(anonymous).toHaveURL(/\/auth\/signin/);
  await expect(anonymous.getByText(/Synthetic Preview documentation/)).toHaveCount(0);
  await Promise.all([admin.close(), superAdmin.close(), anonymous.close()]);
});

test("header and handbook navigation fit the required viewport widths", async ({ browser }) => {
  for (const width of [320, 375, 390, 414, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    await page.goto(adminUrl);
    await expect(page.getByRole("heading", { name: "Infrastructure handbook" })).toBeVisible();

    const layout = await page.evaluate(() => {
      const header = document.querySelector("[data-app-header]");
      const logo = header?.querySelector("img");
      const title = header?.querySelector("[data-portal-title]");
      const signOut = header?.querySelector("a[aria-label='Sign out']");
      const menu = header?.querySelector("button[aria-expanded]");
      const headerRect = header?.getBoundingClientRect();
      const centerY = (element: Element | null | undefined) => {
        const rect = element?.getBoundingClientRect();
        return rect && rect.width > 0 && rect.height > 0 ? rect.top + rect.height / 2 : null;
      };
      const elements = [logo, title, signOut, menu].filter((element) => centerY(element) !== null);
      const bounds = elements.map((element) => element!.getBoundingClientRect());
      return {
        viewport: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        centers: [logo, title, signOut, menu].map(centerY),
        withinHeader: elements.every((element) => {
          const rect = element?.getBoundingClientRect();
          return Boolean(rect && headerRect && rect.left >= headerRect.left && rect.right <= headerRect.right);
        }),
        overlapping: bounds.some((left, index) =>
          bounds
            .slice(index + 1)
            .some(
              (right) =>
                left.left < right.right &&
                left.right > right.left &&
                left.top < right.bottom &&
                left.bottom > right.top,
            ),
        ),
        titleTextFits: (() => {
          const text = title?.querySelector("p");
          return Boolean(text && text.scrollWidth <= text.clientWidth);
        })(),
        menuVisible: Boolean(menu && menu.getBoundingClientRect().width > 0),
        menuBorderRadius: menu ? Number.parseFloat(getComputedStyle(menu).borderTopLeftRadius) : null,
      };
    });

    expect(layout.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(layout.viewport);
    expect(layout.withinHeader, `clipped header element at ${width}px`).toBe(true);
    expect(layout.overlapping, `overlapping header elements at ${width}px`).toBe(false);
    expect(layout.titleTextFits, `clipped portal title at ${width}px`).toBe(true);
    expect(layout.centers.filter((value) => value !== null)).toHaveLength(width < 768 ? 4 : 3);
    const visibleCenters = layout.centers.filter((value): value is number => value !== null);
    expect(
      Math.max(...visibleCenters) - Math.min(...visibleCenters),
      `header alignment at ${width}px`,
    ).toBeLessThanOrEqual(2);
    expect(layout.menuVisible).toBe(width < 768);
    if (width < 768) {
      expect(layout.menuBorderRadius, `menu button is too round at ${width}px`).toBeLessThanOrEqual(14);
    }

    if (width < 768) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(
        page
          .getByRole("navigation", { name: "Mobile navigation" })
          .getByRole("link", { name: "Infrastructure", exact: true }),
      ).toBeVisible();
      const opened = await page.evaluate(() => {
        const header = document.querySelector("[data-app-header]");
        return Array.from(
          header?.querySelectorAll("img,[data-portal-title],a[aria-label='Sign out'],button[aria-expanded]") ?? [],
        )
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 ? rect.top + rect.height / 2 : null;
          })
          .filter((value): value is number => value !== null);
      });
      expect(
        Math.max(...opened) - Math.min(...opened),
        `header shifted when menu opened at ${width}px`,
      ).toBeLessThanOrEqual(2);
    } else {
      await expect(
        page
          .getByRole("navigation", { name: "Primary navigation" })
          .getByRole("link", { name: "Infrastructure", exact: true }),
      ).toBeVisible();
    }
    await page.close();
  }
});

test("handbook search and direct section links stay within the authorized reader", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(adminUrl);
  await page.getByText("Browse sections").click();
  await page.locator("#infrastructure-search-mobile").fill("synthetic topology");
  await page.locator("form:visible button").click();
  await expect(page).toHaveURL(/q=synthetic\+topology/);
  await expect(page.getByRole("heading", { name: "Synthetic topology" })).toBeVisible();
  await page.goto(`${adminUrl}?section=physical-logical-architecture`);
  await expect(page.getByRole("heading", { name: "Physical and logical architecture" })).toBeVisible();
  await page.getByRole("link", { name: "Open the synthetic server inventory" }).click();
  await expect(page).toHaveURL(/section=server-inventory/);
  await expect(page.getByRole("heading", { name: "Server inventory" })).toBeVisible();
});
