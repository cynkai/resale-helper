import { expect, test, type Page } from "@playwright/test";
import type { FullExport } from "../../src/lib/domain/full-export";

async function switchMode(page: Page, demo: boolean) {
  await page.goto("/");
  const enter = page.getByRole("button", { name: /데모 보기/ });
  const leave = page.getByRole("button", { name: "실제 사용으로 돌아가기" });
  await (demo ? enter : leave).click();
  await expect(demo ? leave : enter).toBeVisible();
}

async function currentLibrary(page: Page): Promise<FullExport> {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  return response.json();
}

async function matchingItems(page: Page, name: string) {
  const data = await currentLibrary(page);
  return data.items.filter(item => item.name === name);
}

async function setTimeValue(page: Page, value: string) {
  await page.goto("/triage");
  const input = page.locator("#timeValuePerHour");
  const previous = await input.inputValue();
  await input.fill(value);
  const form = page.getByRole("region", { name: "시간당 가치" });
  await form.getByRole("button").click();
  await expect(form.getByRole("status")).not.toBeEmpty();
  return previous;
}

for (const demo of [false, true]) {
  const mode = demo ? "데모" : "실제";
  test(`${mode} 등록 초안은 다른 탭에서 모드를 바꾸면 보존되고 원래 모드에서만 저장된다`, async ({ page, context }) => {
    const other = await context.newPage();
    if (demo) await switchMode(other, true);
    await page.goto("/items/new");
    const name = `${mode} 등록 초안 모드 확인용`;
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#name").fill(name);
    await page.locator("#condition").selectOption("GOOD");
    await page.locator("#memo").fill("저장 전에 기록한 메모");
    await switchMode(other, !demo);
    const save = page.getByRole("button", { name: "저장", exact: true });
    await save.click();
    await expect(page.getByRole("alert").filter({ hasText: "사용 모드가 바뀌어" })).toBeVisible();
    await expect(page.locator("#category")).toHaveValue("CONSOLE");
    await expect(page.locator("#condition")).toHaveValue("GOOD");
    await expect(page.locator("#name")).toHaveValue(name);
    await expect(page.locator("#memo")).toHaveValue("저장 전에 기록한 메모");
    expect(await matchingItems(other, name)).toHaveLength(0);

    await switchMode(other, demo);
    expect(await matchingItems(other, name)).toHaveLength(0);
    await save.click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
    expect(await matchingItems(other, name)).toMatchObject([{ category: "CONSOLE", condition: "GOOD", memo: "저장 전에 기록한 메모" }]);
  });

  test(`${mode}에서 작성한 템플릿과 비용 묶음은 원래 모드로 돌아와야 등록된다`, async ({ page, context }) => {
    const other = await context.newPage();
    if (demo) await switchMode(other, true);
    await page.goto("/templates");
    const presetPage = await context.newPage();
    await presetPage.goto("/presets");
    const name = `${mode} 보관함 등록 확인`;
    const body = "{이름} 택배 거래 가능합니다.";
    const template = page.locator("#new form");
    const preset = presetPage.locator("#new form");
    await template.getByLabel("템플릿 이름").fill(name);
    await template.getByLabel("본문").fill(body);
    await preset.getByLabel("묶음 이름").fill(name);
    await preset.getByLabel("비율(%)").check();
    await preset.getByLabel("수수료율 (%)").fill("3.5");
    await preset.getByLabel("내가 내는 배송비").fill("3500");

    await switchMode(other, !demo);
    for (const form of [template, preset]) {
      await form.getByRole("button").click();
      await expect(form.getByRole("status")).not.toBeEmpty();
    }
    const switched = await currentLibrary(other);
    expect(switched.listingTemplates.filter(row => row.name === name)).toEqual([]);
    expect(switched.costPresets.filter(row => row.name === name)).toEqual([]);
    await expect(template.getByLabel("본문")).toHaveValue(body);
    await expect(preset.getByLabel("수수료율 (%)")).toHaveValue("3.5");
    await expect(preset.getByLabel("내가 내는 배송비")).toHaveValue("3500");

    await switchMode(other, demo);
    for (const form of [template, preset]) {
      await form.getByRole("button").click();
      await expect(form.locator('[name="name"]')).toBeEmpty();
    }
    const original = await currentLibrary(other);
    expect(original.listingTemplates.filter(row => row.name === name)).toEqual([{ name, body }]);
    expect(original.costPresets.filter(row => row.name === name)).toMatchObject([{ feeRateBp: 350, shipping: 3500 }]);
  });

  test(`${mode}에서 고친 시간당 가치는 모드를 바꾸면 두 보관함의 기존 금액을 유지한다`, async ({ page, context }) => {
    const other = await context.newPage();
    if (demo) await switchMode(other, true);
    const previous = await setTimeValue(page, "6000");
    await page.reload();
    const draft = demo ? "" : "0";
    const input = page.locator("#timeValuePerHour");
    await input.fill(draft);
    const form = page.getByRole("region", { name: "시간당 가치" });

    await switchMode(other, !demo);
    const otherPrevious = await setTimeValue(other, "8000");
    await form.getByRole("button").click();
    await expect(form.getByRole("status")).not.toBeEmpty();
    await other.reload();
    await expect(other.locator("#timeValuePerHour")).toHaveValue("8000");
    await expect(input).toHaveValue(draft);

    await switchMode(other, demo);
    await other.goto("/triage");
    await expect(other.locator("#timeValuePerHour")).toHaveValue("6000");
    await form.getByRole("button").click();
    await expect(form.getByRole("status")).toHaveText(demo ? /비워 두었습니다/ : "저장했습니다.");
    await other.reload();
    await expect(other.locator("#timeValuePerHour")).toHaveValue(draft);
    await setTimeValue(other, previous);
    await switchMode(other, !demo);
    await setTimeValue(other, otherPrevious);
  });
}

test("같은 모드의 다른 탭에서 시간당 가치를 바꾸면 최신 금액을 확인한 뒤 초안을 저장한다", async ({ page, context }) => {
  const other = await context.newPage();
  const previous = await setTimeValue(other, "6000");
  try {
    await page.goto("/triage");
    const form = page.getByRole("region", { name: "시간당 가치" });
    const draft = form.locator("#timeValuePerHour");
    await expect(draft).toHaveValue("6000");
    await draft.fill("0");
    await setTimeValue(other, "18000");
    await form.getByRole("button", { name: "시간당 가치 저장" }).click();
    await expect(form.getByRole("status")).toContainText("18,000원");
    await expect(draft).toHaveValue("0");
    await other.reload();
    await expect(other.locator("#timeValuePerHour")).toHaveValue("18000");

    await setTimeValue(other, "");
    const retry = form.getByRole("button", { name: "현재 값 확인 후 다시 저장" });
    await retry.click();
    await expect(form.getByRole("status")).toContainText("미설정(모름)");
    await expect(draft).toHaveValue("0");
    await retry.click();
    await expect(form.getByRole("status")).toHaveText("저장했습니다.");
    await other.reload();
    await expect(other.locator("#timeValuePerHour")).toHaveValue("0");
  } finally {
    await setTimeValue(other, previous);
  }
});

test("데모에서 연 화면은 물건 CSV를 제출할 수 없고 실제 모드에서 연 화면은 등록할 수 있다", async ({ page, context }) => {
  const other = await context.newPage();
  await switchMode(other, true);
  await page.goto("/items/import");
  await expect(page.getByText(/지금은 데모 모드입니다/)).toBeVisible();
  await expect(page.getByLabel("CSV 파일")).toHaveCount(0);
  await switchMode(other, false);
  await expect(page.getByRole("button", { name: "가져오기", exact: true })).toHaveCount(0);
  await page.reload();
  const name = "실제 모드 CSV 확인용";
  await page.getByLabel("CSV 파일").setInputFiles({
    name: "물건.csv", mimeType: "text/csv", buffer: Buffer.from(`category,name,condition\nBOOK,${name},GOOD`),
  });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 1개를 등록했습니다.")).toBeVisible();
  expect(await matchingItems(other, name)).toHaveLength(1);
});
