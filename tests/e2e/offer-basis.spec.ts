import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { openDb } from "../../src/lib/db/client";
import { costScenarios, items, offers, priceRecords } from "../../src/lib/db/schema";
import { todayYmd } from "../../src/lib/today";

test("직접 판매 기준 자료가 바뀌면 예상가 비교만 보류하고 제안 실수령액과 업체 비교는 유지한다", async ({ page }) => {
  await page.goto("/");
  const { db, close } = openDb("data/e2e.db");
  const item = db.insert(items).values({ name: "제안 기준 변경 확인", category: "CONSOLE", condition: "GOOD", isDemo: false }).returning().get();
  try {
    const today = todayYmd();
    const price = db.insert(priceRecords).values({
      itemId: item.id, isDemo: false, priceType: "ASKING", amountMinor: 20000,
      sourceName: "가상 장터", checkedDate: today, inputRoute: "MANUAL",
    }).returning().get();
    const costs = { feeMode: "AMOUNT", feeAmount: 0, feeRateBp: null, packing: 0, transport: 0 } as const;
    db.insert(costScenarios).values([
      { itemId: item.id, method: "DIRECT", channel: "직거래", saleAmount: 20000, basisPriceRecordId: price.id, basisPriceType: "ASKING", shipping: 3000, ...costs },
      { itemId: item.id, method: "BUYBACK", saleAmount: 10000, shipping: 0, ...costs },
    ]).run();
    const offer = db.insert(offers).values({ itemId: item.id, amount: 18000, channel: "직거래", receivedDate: today }).returning().get();
    await page.goto(`/items/${item.id}`);
    const row = page.getByTestId(`offer-${offer.id}`);
    await expect(row).toContainText("예상 판매금액 20,000원보다 -2,000원");

    await page.getByRole("row", { name: /가상 장터/ }).getByRole("link", { name: "수정" }).click();
    await page.locator("#amount").fill("22000");
    await page.getByRole("button", { name: "가격 자료 저장" }).click();

    await expect(row).toContainText("기준으로 삼은 가격 자료의 금액이 저장 후 바뀌었습니다.");
    await expect(row).not.toContainText("예상 판매금액 20,000원보다");
    await expect(row).toContainText("예상 실수령액 15,000원");
    await expect(row).toContainText("업체 판매 실수령액보다 +5,000원");
    await row.getByRole("link", { name: "기준 금액 확인" }).click();
    const direct = page.getByTestId("scenario-DIRECT");
    await direct.getByRole("button", { name: "최신 기준 금액 적용" }).click();
    await direct.getByRole("button", { name: "금액·비용 저장" }).click();
    await expect(row).toContainText("예상 판매금액 22,000원보다 -4,000원");
  } finally {
    db.delete(items).where(eq(items.id, item.id)).run();
    close();
  }
});
