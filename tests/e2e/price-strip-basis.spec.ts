import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { openDb } from "../../src/lib/db/client";
import { costScenarios, items, postedPrices, priceRecords } from "../../src/lib/db/schema";
import { todayYmd } from "../../src/lib/today";

test("기준 가격을 고치면 분포의 오래된 예상가 선을 보류하고 다시 적용한 금액으로 복구한다", async ({ page }) => {
  // Given
  await page.goto("/");
  const { db, close } = openDb("data/e2e.db");
  const item = db.insert(items).values({ name: "가격 분포 기준 복구", category: "CONSOLE", condition: "GOOD", isDemo: false }).returning().get();
  try {
    const today = todayYmd();
    const price = db.insert(priceRecords).values({
      itemId: item.id, priceType: "ASKING", amountMinor: 20000,
      sourceName: "분포 기준 장터", checkedDate: today, inputRoute: "MANUAL",
    }).returning().get();
    db.insert(priceRecords).values({
      itemId: item.id, priceType: "ASKING", amountMinor: 22000,
      sourceName: "분포 비교 장터", checkedDate: today, inputRoute: "MANUAL",
    }).run();
    const costs = { feeMode: "AMOUNT", feeAmount: 0, packing: 0, transport: 0 } as const;
    db.insert(costScenarios).values([
      { itemId: item.id, method: "DIRECT", channel: "장터", saleAmount: 20000, basisPriceRecordId: price.id, basisPriceType: "ASKING", shipping: 3000, ...costs },
      { itemId: item.id, method: "BUYBACK", saleAmount: 10000, shipping: 0, ...costs },
    ]).run();
    db.insert(postedPrices).values({ itemId: item.id, postedDate: today, amount: 19000, channel: "장터" }).run();
    await page.goto(`/items/${item.id}`);
    await expect(page.getByTestId("strip-sale")).toContainText("20,000원");
    await expect(page.getByTestId("strip-basis-review")).toHaveCount(0);

    // When
    await page.getByRole("row", { name: /분포 기준 장터/ }).getByRole("link", { name: "수정" }).click();
    await page.locator("#amount").fill("24000");
    await page.getByRole("button", { name: "가격 자료 저장" }).click();

    // Then
    await expect(page.getByTestId("basis-issues-DIRECT")).toBeVisible();
    await expect(page.getByTestId("strip-sale")).toHaveCount(0);
    await expect(page.getByTestId("strip-break-even")).toContainText("13,000원");
    await expect(page.getByTestId("strip-posted")).toContainText("19,000원");
    const review = page.getByTestId("strip-basis-review");
    await expect(review).toBeVisible();

    // When
    await review.getByRole("link").click();
    await expect(page).toHaveURL(/#net$/);
    const direct = page.getByTestId("scenario-DIRECT").locator("form:has(#direct-basis)");
    await direct.getByRole("button", { name: "최신 기준 금액 적용" }).click();
    await direct.getByRole("button", { name: "금액·비용 저장" }).click();

    // Then
    await expect(page.getByTestId("strip-sale")).toContainText("24,000원");
    await expect(review).toHaveCount(0);
    await expect(page.getByTestId("strip-break-even")).toContainText("13,000원");
    await expect(page.getByTestId("strip-posted")).toContainText("19,000원");
  } finally {
    db.delete(items).where(eq(items.id, item.id)).run();
    close();
  }
});
