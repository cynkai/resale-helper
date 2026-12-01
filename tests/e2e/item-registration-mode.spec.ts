import { expect, test, type Page } from "@playwright/test";
import type { buildFullExport } from "../../src/lib/domain/full-export";

async function switchMode(page: Page, demo: boolean) {
  await page.goto("/");
  const enter = page.getByRole("button", { name: /데모 보기/ });
  const leave = page.getByRole("button", { name: "실제 사용으로 돌아가기" });
  await (demo ? enter : leave).click();
  await expect(demo ? leave : enter).toBeVisible();
}

async function matchingItems(page: Page, name: string) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const data: ReturnType<typeof buildFullExport> = await response.json();
  return data.items.filter(item => item.name === name);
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
}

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
