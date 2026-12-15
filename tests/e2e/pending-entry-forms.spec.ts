import { expect, test, type Locator, type Page } from "@playwright/test";

async function checkPendingSave(page: Page, form: Locator, buttonName: string) {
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
    const fields = form.locator('input:not([type="hidden"]):not([type="radio"]), textarea');
    for (const field of await fields.all()) await expect(field).not.toBeEditable();
    for (const radio of await form.getByRole("radio").all()) await expect(radio).toBeDisabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
}

for (const entry of [
  { prefix: "offer", dateField: "receivedDate", submit: "제안 기록", rows: "#offers li[data-testid]" },
  { prefix: "posted", dateField: "postedDate", submit: "올린 가격 기록", rows: '[data-testid="posted-prices"] li[data-testid]' },
] as const) {
  test(`${entry.submit}을 저장하는 동안 입력을 보호하고 완료 뒤 다음 기록을 받는다`, async ({ page }) => {
    await page.goto("/items/new");
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#name").fill(`응답 대기 중 ${entry.submit} 검증`);
    await page.locator("#condition").selectOption("GOOD");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
    const form = page.locator(`form:has(#${entry.prefix}-amount)`);
    await form.locator(`#${entry.prefix}-${entry.dateField}`).fill("2026-01-01");
    await form.locator(`#${entry.prefix}-amount`).fill("17000");
    await form.locator(`#${entry.prefix}-channel`).fill("직거래");
    await form.locator(`#${entry.prefix}-memo`).fill("첫 기록");
    await checkPendingSave(page, form, entry.submit);

    await expect(page.locator(entry.rows)).toHaveCount(1);
    await expect(page.locator(entry.rows)).toContainText("17,000원");
    await expect(page.locator(entry.rows)).toContainText("첫 기록");
    await expect(form.locator(`#${entry.prefix}-amount`)).toHaveValue("");
    await expect(form.locator(`#${entry.prefix}-amount`)).toBeEditable();
    await form.locator(`#${entry.prefix}-amount`).fill("16000");
    await form.locator(`#${entry.prefix}-memo`).fill("다음 기록");
    await form.getByRole("button", { name: entry.submit, exact: true }).click();
    await expect(page.locator(entry.rows)).toHaveCount(2);
    await page.reload();
    const second = page.locator(entry.rows).filter({ hasText: "다음 기록" });
    await expect(second).toHaveCount(1);
    await expect(second).toContainText("16,000원");
  });
}

for (const library of [
  { path: "/templates", kind: "template", name: "템플릿 이름", field: "본문", value: "택배로 보낼 수 있습니다.", create: "템플릿 만들기", save: "템플릿 저장" },
  { path: "/presets", kind: "preset", name: "묶음 이름", field: "내가 내는 배송비", value: "3500", create: "묶음 만들기", save: "묶음 저장" },
] as const) {
  test(`${library.kind} 저장 중 입력을 보호하고 오류 뒤 같은 내용을 고쳐 저장한다`, async ({ page }) => {
    await page.goto(library.path);
    const create = page.locator("#new form");
    await create.getByLabel(library.field).fill(library.value);
    if (library.kind === "preset") {
      await create.getByRole("radio", { name: "비율(%)" }).check();
      await create.getByLabel("수수료율 (%)").fill("3.5");
    }

    for (const valid of [false, true]) {
      if (valid) await create.getByLabel(library.name).fill(`대기 중 ${library.kind}`);
      await checkPendingSave(page, create, library.create);
      if (!valid) {
        await expect(create.getByRole("status")).toHaveText("입력 내용을 확인해 주세요.");
        await expect(create.getByLabel(library.field)).toHaveValue(library.value);
        await expect(create.getByLabel(library.name)).toBeEditable();
        if (library.kind === "preset") {
          await expect(create.getByRole("radio", { name: "비율(%)" })).toBeEnabled();
          await expect(create.getByRole("radio", { name: "비율(%)" })).toBeChecked();
          await expect(create.getByLabel("수수료율 (%)")).toHaveValue("3.5");
        }
      }
    }

    await expect(create.getByLabel(library.name)).toBeEmpty();
    await expect(create.getByLabel(library.name)).toBeEditable();
    await page.reload();
    const row = page.getByTestId(new RegExp(`^${library.kind}-\\d+$`)).last();
    const rowId = await row.getAttribute("data-testid");
    if (!rowId) throw new Error("저장한 행 없음");
    await expect(row.getByLabel(library.name)).toHaveValue(`대기 중 ${library.kind}`);
    await expect(row.getByLabel(library.field)).toHaveValue(library.value);
    if (library.kind === "preset") {
      await expect(row.getByRole("radio", { name: "비율(%)" })).toBeChecked();
      await expect(row.getByLabel("수수료율 (%)")).toHaveValue("3.5");
    }
    await row.getByLabel(library.name).fill(`저장 후 수정한 ${library.kind}`);
    await row.getByRole("button", { name: library.save, exact: true }).click();
    await expect(page.getByTestId(rowId).getByRole("status").first()).toHaveText("저장했습니다.");
    await expect(page.getByTestId(rowId).getByLabel(library.name)).toHaveValue(`저장 후 수정한 ${library.kind}`);
    await page.reload();
    await expect(page.getByTestId(rowId).getByLabel(library.name)).toHaveValue(`저장 후 수정한 ${library.kind}`);
  });
}

test("확장 ID 저장 중에는 입력을 보호하고 오류 뒤 다시 수정할 수 있다", async ({ page }) => {
  await page.goto("/settings");
  const input = page.locator("#extensionId");
  const form = page.locator("#import-extension form");
  await input.fill("미완성 ID");
  await checkPendingSave(page, form, "확장 ID 저장");
  await expect(page.locator("#extensionId-error")).toContainText("32자");
  await expect(input).toHaveValue("미완성 ID");
  await expect(input).toBeEditable();
});

test("시간당 가치 저장 중에는 새 값을 받지 않고 오류가 돌아오면 입력을 다시 고칠 수 있다", async ({ page }) => {
  await page.goto("/triage");
  const input = page.getByLabel("내 시간은 시간당 (원)");
  const form = page.getByRole("region", { name: "시간당 가치" }).locator("form");
  const previous = await input.inputValue();
  await input.fill("-1");
  await checkPendingSave(page, form, "시간당 가치 저장");
  await expect(page.locator("#timeValuePerHour-error")).toContainText("0 이상의 정수");
  await expect(input).toHaveValue("-1");
  await expect(input).toBeEditable();
  await input.fill(previous);
  await form.getByRole("button", { name: "시간당 가치 저장" }).click();
  await expect(page.locator("#timeValuePerHour-error")).toHaveCount(0);
  await page.reload();
  await expect(input).toHaveValue(previous);
});
