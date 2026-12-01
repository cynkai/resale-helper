import { expect, test } from "@playwright/test";

test("수동 가격 자료에는 매물에서 확인한 식별정보와 상태만 기록한다", async ({ page }) => {
  const name = "매물 확인 테스트 기기";
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#identifier").fill("HEG-001");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemId = Number(new URL(page.url()).pathname.split("/").pop());

  await page.getByRole("link", { name: "가격 자료 추가", exact: true }).click();
  await page.locator("#amount").fill("210000");
  await page.locator("#sourceName").fill("설명 없는 매물");
  await page.getByRole("button", { name: "저장하고 하나 더 추가" }).click();
  await expect(page.getByTestId("saved-again")).toBeVisible();
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const exported = await response.json();
  const item = exported.items.find((entry: { id: number }) => entry.id === itemId);
  expect(item.prices).toMatchObject([{ productIdentifier: null, condition: null }]);
  await expect(page.locator("#productIdentifier")).toHaveValue("");
  await expect(page.locator("#condition")).toHaveValue("");

  await page.locator("#amount").fill("125000");
  await page.locator("#sourceName").fill("다른 모델 매물");
  await page.locator("#productIdentifier").fill("HDH-001");
  await page.locator("#condition").selectOption("FAIR");
  await page.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  const unknown = page.getByRole("row").filter({ hasText: "설명 없는 매물" });
  await expect(unknown).toContainText("상품 식별정보 미확인");
  await expect(unknown).toContainText("상태 미확인");
  const mismatch = page.getByRole("row").filter({ hasText: "다른 모델 매물" });
  await expect(mismatch).toContainText("다른 상품(식별정보 불일치)");
  await expect(mismatch).toContainText("상태가 다름");

  await unknown.getByRole("link", { name: "수정" }).click();
  await expect(page.locator("#productIdentifier")).toHaveValue("");
  await expect(page.locator("#condition")).toHaveValue("");
  await page.locator("#productIdentifier").fill("HEG-001");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  await expect(unknown).toContainText("비교에 포함");
  await expect(unknown).not.toContainText("미확인");
});
