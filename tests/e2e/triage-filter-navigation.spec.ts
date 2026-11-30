import { expect, test } from "@playwright/test";

for (const firstFilter of ["verdict", "category"] as const) {
  test(`첫 ${firstFilter} 응답이 늦어도 다음 배분 조건을 함께 적용한다`, async ({ page }) => {
    // Given
    await page.goto("/");
    await page.getByRole("button", { name: /데모 보기/ }).click();
    await expect(page.getByRole("heading", { name: "내 물건 (데모)" })).toBeVisible();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const { promise: firstRequest, resolve: started } = Promise.withResolvers<void>();
    await page.route("**/triage?**", async route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has(firstFilter) && !params.has(firstFilter === "verdict" ? "category" : "verdict")) {
        started();
        await held;
      }
      await route.continue();
    });
    await page.goto("/triage");
    const filters = page.getByRole("navigation", { name: "배분 표 거르기" });
    const verdict = filters.getByRole("link", { name: /^판단 보류 \d+$/ });
    const category = filters.getByRole("link", { name: "도서", exact: true });
    const first = firstFilter === "verdict" ? verdict : category;
    const second = firstFilter === "verdict" ? category : verdict;

    // When
    try {
      await first.click();
      await firstRequest;
      await expect(second).toHaveAttribute("href", "/triage?verdict=UNDECIDED&category=BOOK");
      await expect(filters).toHaveAttribute("aria-busy", "true");
      await expect(filters.getByRole("status")).toBeVisible();
      const combined = page.waitForRequest(request => {
        const params = new URL(request.url()).searchParams;
        return params.get("verdict") === "UNDECIDED" && params.get("category") === "BOOK";
      });
      await second.click();
      await combined;
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
    }

    // Then
    await expect(page).toHaveURL(/\/triage\?verdict=UNDECIDED&category=BOOK$/);
    await expect(verdict).toHaveAttribute("aria-current", "true");
    await expect(category).toHaveAttribute("aria-current", "true");
    await expect(filters).toHaveAttribute("aria-busy", "false");
    await expect(filters.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "현재 조건으로 CSV 받기" }))
      .toHaveAttribute("href", "/api/export/triage?verdict=UNDECIDED&category=BOOK&mode=demo");
  });
}
