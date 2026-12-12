import { expect, test, type Page } from "@playwright/test";

async function fixture(page: Page) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("재확인 revision 기기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const path = new URL(page.url()).pathname;
  for (const source of ["재확인 장터 A", "재확인 장터 B"]) {
    await page.goto(`${path}/prices/new`);
    await page.locator("#sourceName").fill(source);
    await page.locator("#amount").fill("12000");
    await page.locator("#checkedDate").fill("2026-11-01");
    await page.getByRole("button", { name: "가격 자료 저장" }).click();
    await expect(page).toHaveURL(new RegExp(`${path}#prices$`));
  }
  return path;
}

test("한꺼번에 처리 중에는 선택을 잠그고 완료 후에는 새로 고른 자료만 처리한다", async ({ page }) => {
  const path = await fixture(page);
  const form = page.getByTestId("bulk-prices");
  const first = page.getByRole("row").filter({ hasText: "재확인 장터 A" });
  const second = page.getByRole("row").filter({ hasText: "재확인 장터 B" });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(`**${path}`, async (route) => {
    if (route.request().method() === "POST") {
      started.resolve();
      await release.promise;
    }
    await route.continue();
  });
  try {
    await first.getByRole("checkbox").check();
    await form.getByRole("button", { name: "비교에서 빼기" }).click();
    await started.promise;
    await expect(form).toHaveAttribute("aria-busy", "true");
    for (const button of await form.getByRole("button").all()) await expect(button).toBeDisabled();
    await expect(first.getByRole("checkbox")).toBeDisabled();
    await expect(second.getByRole("checkbox")).toBeDisabled();
    await expect(second.getByRole("button", { name: "삭제", exact: true })).toBeEnabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(form).toHaveAttribute("aria-busy", "false");
  await expect(first).toContainText("직접 제외함");
  await expect(second).toContainText("비교에 포함");
  await expect(first.getByRole("checkbox")).not.toBeChecked();
  await expect(second.getByRole("checkbox")).toBeEnabled();

  await second.getByRole("checkbox").check();
  page.once("dialog", (dialog) => dialog.accept());
  await form.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(second).toHaveCount(0);
  await expect(first).toContainText("직접 제외함");
});

for (const bulk of [false, true]) {
  test(`stale ${bulk ? "bulk" : "single"} recheck aborts and fresh retry succeeds`, async ({ page, context }) => {
    // Given: a reviewed list and a concurrent price edit.
    const path = await fixture(page);
    const list = await context.newPage();
    list.on("dialog", (dialog) => dialog.accept());
    await list.goto(`${path}?days=all&sort=amount_desc#prices`);
    const originalUrl = list.url();
    const a = list.getByRole("row").filter({ hasText: "재확인 장터 A" });
    const b = list.getByRole("row").filter({ hasText: "재확인 장터 B" });
    await page.getByRole("row").filter({ hasText: "재확인 장터 A" }).getByRole("link", { name: "수정", exact: true }).click();
    await page.locator("#amount").fill("18000");
    await page.getByRole("button", { name: "가격 자료 저장" }).click();
    await expect(page.getByRole("row").filter({ hasText: "재확인 장터 A" })).toContainText("18,000원");
    // When: the old list certifies the previously displayed value.
    if (bulk) {
      await a.getByRole("checkbox").check();
      await b.getByRole("checkbox").check();
      await list.getByTestId("bulk-prices").getByRole("button", { name: "오늘 다시 확인함" }).click();
    } else {
      await a.getByRole("button", { name: "오늘 다시 확인함" }).click();
    }
    // Then: all dates are preserved and the same filtered list offers safe retry.
    const feedback = list.locator("#prices").getByRole("alert");
    await expect(feedback).toContainText("확인일을 바꾸지 않았습니다");
    await expect(list).toHaveURL(originalUrl);
    await expect(a).toContainText("18,000원");
    await expect(a).toContainText("2026-11-01");
    await expect(b).toContainText("2026-11-01");
    await feedback.screenshot({ path: test.info().outputPath("stale-recheck.png") });
    if (bulk) {
      await a.getByRole("checkbox").check();
      await b.getByRole("checkbox").check();
      await list.getByTestId("bulk-prices").getByRole("button", { name: "오늘 다시 확인함" }).click();
      await expect(b).toContainText("오늘 확인");
    } else {
      await a.getByRole("button", { name: "오늘 다시 확인함" }).click();
    }
    await expect(a).toContainText("오늘 확인");
    await expect(a.locator("details summary")).toContainText("이전 값 2건");
    await a.screenshot({ path: test.info().outputPath("fresh-recheck.png") });
  });
}

for (const bulk of [false, true]) {
  test(`${bulk ? "bulk" : "single"} recheck rejects missing revision`, async ({ page }) => {
    // Given: a submission without the rendered revision.
    await fixture(page);
    page.on("dialog", (dialog) => dialog.accept());
    const row = page.getByRole("row").filter({ hasText: "재확인 장터 A" });
    if (bulk) {
      await row.getByRole("checkbox").check();
      await row.locator('input[name^="revision-"]').evaluate((element) => element.remove());
    } else {
      await row.locator('input[name="editRevision"]').evaluate((element) => element.remove());
    }
    // When
    await (bulk ? page.getByTestId("bulk-prices") : row).getByRole("button", { name: "오늘 다시 확인함" }).click();
    // Then
    await expect(page.locator("#prices").getByRole("alert")).toContainText("확인할 자료 정보가 없습니다");
    await page.reload();
    await expect(row).toContainText("2026-11-01");
    await expect(row.locator("details summary")).toHaveCount(0);
  });
}

test("single recheck feedback survives a concurrently deleted row", async ({ page, context }) => {
  // Given: a list whose first row is deleted in another tab.
  const path = await fixture(page);
  const list = await context.newPage();
  list.on("dialog", (dialog) => dialog.accept());
  page.on("dialog", (dialog) => dialog.accept());
  await list.goto(`${path}?days=all&sort=amount_desc#prices`);
  const originalUrl = list.url();
  await page.getByRole("row").filter({ hasText: "재확인 장터 A" }).getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "재확인 장터 A" })).toHaveCount(0);
  // When
  await list.getByRole("row").filter({ hasText: "재확인 장터 A" }).getByRole("button", { name: "오늘 다시 확인함" }).click();
  // Then: feedback outlives the vanished form and surviving records are untouched.
  await expect(list.getByRole("row").filter({ hasText: "재확인 장터 A" })).toHaveCount(0);
  const feedback = list.locator("#prices").getByRole("alert");
  await expect(feedback).toContainText("확인일을 바꾸지 않았습니다");
  await expect(list.getByRole("row").filter({ hasText: "재확인 장터 B" })).toContainText("2026-11-01");
  await expect(list).toHaveURL(originalUrl);
  await feedback.screenshot({ path: test.info().outputPath("deleted-recheck-feedback.png") });
});
