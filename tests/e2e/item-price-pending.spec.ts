import { expect, test, type Locator, type Page } from "@playwright/test";

async function holdSaveAndCheckInputs(page: Page, form: Locator, buttonName: string) {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(page.url(), async route => {
    if (route.request().method() === "POST") {
      started.resolve();
      await release.promise;
    }
    await route.continue();
  });
  try {
    await form.getByRole("button", { name: buttonName, exact: true }).click();
    await started.promise;
    await expect(form.getByRole("button", { name: "저장 중…" })).toBeDisabled();
    for (const field of await form.locator('input:not([type="hidden"]):visible, textarea:visible').all()) {
      await expect(field).not.toBeEditable();
    }
    for (const select of await form.locator("select:visible").all()) await expect(select).toBeDisabled();
    for (const button of await form.getByRole("button").all()) await expect(button).toBeDisabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
}

test("물건 등록·수정 저장 중에는 입력을 잠그고 오류 뒤 보존한 초안을 고쳐 저장한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("ELECTRONICS");
  await page.locator("#identifier").fill("a3090");
  await page.locator("#name").fill("물건 대기 검증");
  await page.locator("#memo").fill("등록 메모");
  let form = page.locator("form:has(#name)");

  await holdSaveAndCheckInputs(page, form, "저장");

  await expect(page.locator("#condition-error")).toBeVisible();
  await expect(page.locator("#name")).toHaveValue("물건 대기 검증");
  await expect(page.locator("#memo")).toHaveValue("등록 메모");
  await expect(page.locator("#memo")).toBeEditable();
  await page.locator("#condition").selectOption("GOOD");
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();
  await page.goto(`${itemUrl}/edit`);
  form = page.locator("form:has(#name)");
  await page.locator("#name").fill("");
  await page.locator("#memo").fill("수정 메모");

  await holdSaveAndCheckInputs(page, form, "저장");

  await expect(page.locator("#name-error")).toBeVisible();
  await expect(page.locator("#memo")).toHaveValue("수정 메모");
  await page.locator("#name").fill("물건 수정 완료");
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(itemUrl);
  await page.goto(`${itemUrl}/edit`);
  await expect(page.locator("#name")).toHaveValue("물건 수정 완료");
  await expect(page.locator("#memo")).toHaveValue("수정 메모");
});

test("가격 자료 등록·수정 저장 중에는 입력을 잠그고 오류 뒤 같은 유형의 초안을 고쳐 저장한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("가격 입력 대기 검증");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();
  await page.goto(`${itemUrl}/prices/new`);
  await page.locator("#priceType").selectOption("BUYBACK_QUOTE");
  await page.locator("#amount").fill("-1");
  await page.locator("#sourceName").fill("입력 보호 업체");
  await page.locator("#checkedDate").fill("2026-01-01");
  await page.locator("#quoteValidUntil").fill("2026-12-31");
  await page.locator("#memo").fill("방문 견적 메모");
  let form = page.locator("form:has(#amount)");

  await holdSaveAndCheckInputs(page, form, "가격 자료 저장");

  await expect(page.locator("#amount-error")).toBeVisible();
  await expect(page.locator("#priceType")).toHaveValue("BUYBACK_QUOTE");
  await expect(page.locator("#quoteValidUntil")).toHaveValue("2026-12-31");
  await expect(page.locator("#memo")).toHaveValue("방문 견적 메모");
  await page.locator("#amount").fill("17000");
  await form.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${itemUrl}#prices$`));
  const edit = page.locator('a[href*="/prices/"][href$="/edit"]').last();
  await edit.click();
  await expect(page).toHaveURL(/\/prices\/\d+\/edit$/);
  form = page.locator("form:has(#amount)");
  const editUrl = page.url();
  await page.locator("#amount").fill("-2");
  await page.locator("#memo").fill("수정한 방문 견적");

  await holdSaveAndCheckInputs(page, form, "가격 자료 저장");

  await expect(page.locator("#amount-error")).toBeVisible();
  await expect(page.locator("#memo")).toHaveValue("수정한 방문 견적");
  await page.locator("#amount").fill("18000");
  await form.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${itemUrl}#prices$`));
  await page.goto(editUrl);
  await expect(page.locator("#amount")).toHaveValue("18000");
  await expect(page.locator("#memo")).toHaveValue("수정한 방문 견적");
});

test("물건 저장을 시작하면 진행 중 서지정보 조회를 취소해 오류 뒤 초안을 바꾸지 않는다", async ({ page }) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/books/lookup?*", async route => {
    started.resolve();
    await release.promise;
    await route.fulfill({ json: {
      status: "found", isbn13: "9780306406157", providerLabel: "테스트",
      data: { title: "늦게 도착한 제목", author: null, publisher: null, edition: null },
    } });
  });
  try {
    await page.goto("/items/new");
    await page.locator("#identifier").fill("9780306406157");
    await page.locator("#name").fill("내가 저장하려던 제목");
    await page.getByRole("button", { name: "서지정보 조회", exact: true }).click();
    await started.promise;
    const aborted = page.waitForEvent("requestfailed", request => request.url().includes("/api/books/lookup?"));

    await page.getByRole("button", { name: "저장", exact: true }).click();

    await aborted;
    await expect(page.locator("#condition-error")).toBeVisible();
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await expect(page.locator("#name")).toHaveValue("내가 저장하려던 제목");
    await expect(page.getByRole("button", { name: "서지정보 조회", exact: true })).toBeEnabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
});
