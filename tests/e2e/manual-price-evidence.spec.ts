import { expect, test, type Page } from "@playwright/test";

async function openPriceForm(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#identifier").fill("HEG-001");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemId = Number(new URL(page.url()).pathname.split("/").pop());
  await page.getByRole("link", { name: "가격 자료 추가", exact: true }).click();
  return itemId;
}

test("수동 가격 자료에는 매물에서 확인한 식별정보와 상태만 기록한다", async ({ page }) => {
  const itemId = await openPriceForm(page, "매물 확인 테스트 기기");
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

test("견적 수정 중 유형을 잠시 바꿔도 새 조건을 보존하고 다른 유형으로 저장하면 견적 조건을 비운다", async ({ page }) => {
  await openPriceForm(page, "견적 조건 편집 기기");
  await page.locator("#priceType").selectOption("BUYBACK_QUOTE");
  await page.locator("#amount").fill("20000");
  await page.locator("#sourceName").fill("방문 견적 업체");
  await page.locator("#memo").fill("매장 방문");
  await page.locator("#quoteValidUntil").fill("2030-01-10");
  await page.locator("#deductionTerms").fill("부속품 누락 시 감액");
  const save = page.getByRole("button", { name: "가격 자료 저장", exact: true });
  const edit = page.getByRole("row").filter({ hasText: "방문 견적 업체" }).getByRole("link", { name: "수정" });
  await save.click();
  await edit.click();
  await page.locator("#quoteValidUntil").fill("2030-01-20");
  await page.locator("#deductionTerms").fill("충전기 없이도 감액 없음");
  await page.locator("#priceType").selectOption("ASKING");
  await expect(page.locator("#quoteValidUntil")).toBeHidden();
  await page.locator("#priceType").selectOption("BUYBACK_QUOTE");
  await save.click();
  await edit.click();
  await expect(page.locator("#quoteValidUntil")).toHaveValue("2030-01-20");
  await expect(page.locator("#deductionTerms")).toHaveValue("충전기 없이도 감액 없음");

  await page.locator("#priceType").selectOption("ASKING");
  await save.click();
  await edit.click();
  await expect(page.locator("#priceType")).toHaveValue("ASKING");
  await page.locator("#priceType").selectOption("BUYBACK_QUOTE");
  await expect(page.locator("#quoteValidUntil")).toHaveValue("");
  await expect(page.locator("#deductionTerms")).toHaveValue("");
});

test("추가 정보의 거래일 오류가 보이고 날짜를 고쳐서 다시 저장할 수 있다", async ({ page }) => {
  await openPriceForm(page, "추가 정보 오류 복구 기기");
  await page.locator("#amount").fill("15000");
  await page.locator("#sourceName").fill("거래일 확인 장터");
  await page.getByText("추가 정보 (선택)", { exact: true }).click();
  await page.locator("#tradeDate").fill("2020-01-01");
  const save = page.getByRole("button", { name: "가격 자료 저장", exact: true });
  await save.click();
  await expect(page.locator("#tradeDate-error")).toBeVisible();
  await expect(page.locator("#tradeDate")).toHaveValue("2020-01-01");
  await page.locator("#tradeDate").fill("");
  await save.click();
  await expect(page.getByRole("row").filter({ hasText: "거래일 확인 장터" })).toBeVisible();
});
