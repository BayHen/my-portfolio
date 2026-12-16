import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("homepage navigation and project details", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("link", { name: /Xem dự án/ }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page
    .getByRole("link", { name: /Xem chi tiết/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Coffee Shop Management System",
  );
  await expect(page.getByText("Dữ liệu mẫu").first()).toBeVisible();
});

test("homepage hero links are reachable by keyboard", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", {
      level: 1,
      name: "Xây dựng sản phẩm từ nền tảng vững.",
    }),
  ).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Bỏ qua điều hướng" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(
    main.getByRole("link", { name: "Xem dự án", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    main.getByRole("link", { name: "Liên hệ", exact: true }),
  ).toBeFocused();
});

test("project cards in the same row share a height and align their detail links", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The mobile grid has one column.");
  await page.setViewportSize({ width: 900, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/projects");

  const cards = page.getByRole("article").filter({
    has: page.getByRole("link", { name: "Xem chi tiết", exact: true }),
  });
  await expect(cards).toHaveCount(2);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  const first = await cards.first().boundingBox();
  const second = await cards.last().boundingBox();
  const detailLinks = cards.getByRole("link", {
    name: "Xem chi tiết",
    exact: true,
  });
  const firstLink = await detailLinks.first().boundingBox();
  const secondLink = await detailLinks.last().boundingBox();
  if (!first || !second || !firstLink || !secondLink) {
    throw new Error(
      "Expected both project cards and detail links to be visible.",
    );
  }

  expect(second.x).toBeGreaterThanOrEqual(first.x + first.width);
  expect(Math.abs(first.y - second.y)).toBeLessThan(1);
  expect(Math.abs(first.height - second.height)).toBeLessThan(1);
  expect(Math.abs(firstLink.y - secondLink.y)).toBeLessThan(1);
  expect(
    Math.abs(
      firstLink.y + firstLink.height - (secondLink.y + secondLink.height),
    ),
  ).toBeLessThan(1);
});

test("filters and invalid slug", async ({ page }) => {
  await page.goto("/projects");
  await page.getByRole("link", { name: "FastAPI" }).click();
  await expect(page).toHaveURL(/technology=FastAPI/);
  await expect(
    page.getByRole("heading", { name: "Coffee Shop Management System" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "VoiceMorph Studio" }),
  ).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: /Tìm dự án/ });
  await search.fill("VoiceMorph");
  await expect(page.getByRole("status")).toHaveText("0 mục phù hợp");
  await expect(page.getByRole("link", { name: /Xem chi tiết/ })).toHaveCount(0);
  await search.press("Tab");
  await expect(
    page.getByRole("button", { name: "Xóa tìm kiếm" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("status")).toHaveText("1 mục phù hợp");
  await expect(page).toHaveURL(/technology=FastAPI/);

  const response = await page.goto("/projects/unknown-slug");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Về trang chủ" })).toBeVisible();
});

test("announces zero results when the server filter matches no projects", async ({
  page,
}) => {
  await page.goto("/projects?technology=unknown-technology");
  await expect(page.getByRole("status")).toHaveText("0 mục phù hợp");
  await expect(
    page.getByRole("heading", { name: "Không tìm thấy dự án" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Xóa bộ lọc" })).toHaveAttribute(
    "href",
    "/projects",
  );
});

test("theme persists and the resume action stays absent", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Mở menu" }).click();
  await page.getByRole("button", { name: "Chế độ tối" }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.goto("/about");
  await expect(page.getByRole("link", { name: "Download CV" })).toHaveCount(0);
});

test("contact validation, provider acceptance and failure", async ({
  page,
}) => {
  await page.route("**/api/contact", async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({
      status: body.message === "Provider failure test" ? 502 : 202,
      contentType: "application/json",
      body:
        body.message === "Provider failure test"
          ? JSON.stringify({ error: "Provider error" })
          : JSON.stringify({ accepted: true }),
    });
  });
  await page.goto("/contact");
  const send = page.getByRole("button", { name: "Gửi lời nhắn" });
  await send.click();
  await expect(page.getByText(/Tên phải có/)).toBeVisible();
  await page.getByLabel("Tên *").fill("Ada");
  await page.getByLabel("Email *").fill("ada@example.com");
  await page.getByLabel("Lời nhắn *").fill("Hello from a browser test.");
  await send.click();
  await expect(page.getByRole("status")).toContainText("đã tiếp nhận");
  await page.getByLabel("Tên *").fill("Ada");
  await page.getByLabel("Email *").fill("ada@example.com");
  await page.getByLabel("Lời nhắn *").fill("Provider failure test");
  await send.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Provider error" }),
  ).toBeVisible();
});

test("mobile navigation, layout width and reduced motion", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Mở menu" }).click();
    await expect(
      page.getByRole("navigation", { name: "Điều hướng di động" }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Điều hướng di động" })
      .getByRole("link", { name: "About" })
      .click();
    await expect(page).toHaveURL(/\/about$/);
  }
  for (const path of [
    "/",
    "/projects",
    "/projects/coffee-shop-management-system",
    "/about",
    "/contact",
  ]) {
    await page.goto(path);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `${path} has horizontal overflow`,
    ).toBe(true);
    if (path === "/" || path === "/projects") {
      const glow = page.locator(".pointer-glow").first();
      await expect(glow).toBeVisible();
      const glowDisplay = await glow.evaluate(
        (element) => getComputedStyle(element, "::before").display,
      );
      expect(glowDisplay).toBe("none");
      await expect(page.locator(".pointer-tilt").first()).toHaveCSS(
        "transform",
        "none",
      );
    }
  }
  await page.screenshot({
    path: testInfo.outputPath(`contact-${isMobile ? "mobile" : "desktop"}.png`),
    fullPage: true,
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const path of ["/", "/projects", "/admin/login"]) {
    test(`core accessibility rules on ${path} in ${colorScheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.locator("html")).toHaveClass(colorScheme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

test("admin login controls are reachable by keyboard", async ({ page }) => {
  await page.goto("/admin/login");
  for (const control of [
    page.getByRole("link", { name: "Bỏ qua điều hướng" }),
    page.getByLabel("Email", { exact: true }),
    page.getByLabel("Mật khẩu", { exact: true }),
    page.getByRole("button", { name: "Đăng nhập", exact: true }),
  ]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
});
