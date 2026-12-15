import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { openDb } from "../../src/lib/db/client";
import { items, priceRecords } from "../../src/lib/db/schema";
import { todayYmd } from "../../src/lib/today";

for (const [low, high] of [[20000, 20100], [999999999900, 1000000000000], [999999999810, 999999999815]] as const) {
  test(`${low}~${high}원 분포의 양 끝 눈금은 좁은 화면에서도 겹치지 않는다`, async ({ page }) => {
    await page.goto("/");
    const { db, close } = openDb("data/e2e.db");
    const item = db.insert(items).values({ name: "눈금 정확도 검증 기기", category: "CONSOLE", condition: "GOOD" }).returning().get();
    try {
      db.insert(priceRecords).values([low, high].map(amount => ({
        itemId: item.id, amountMinor: amount, priceType: "ASKING" as const,
        sourceName: `검증 ${amount}`, checkedDate: todayYmd(), inputRoute: "MANUAL" as const,
      }))).run();

      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto(`/items/${item.id}`);
      const figure = page.getByTestId("price-strip");
      const ticks = figure.getByTestId("strip-tick");
      await expect(figure).toBeVisible();
      await figure.scrollIntoViewIfNeeded();

      const first = await ticks.first().boundingBox();
      const last = await ticks.last().boundingBox();
      if (!first || !last) throw new Error("눈금 위치를 읽을 수 없습니다.");
      const overlaps = first.x < last.x + last.width && last.x < first.x + first.width
        && first.y < last.y + last.height && last.y < first.y + first.height;
      expect(overlaps).toBe(false);
      await expect(ticks.first()).toHaveAttribute("title", `${low.toLocaleString("ko-KR")}원`);
      await expect(ticks.last()).toHaveAttribute("title", `${high.toLocaleString("ko-KR")}원`);

      await page.setViewportSize({ width: 1440, height: 900 });
      if (low === 20000) {
        await expect(ticks.nth(1).locator("span").last()).toBeVisible();
      }
    } finally {
      db.delete(items).where(eq(items.id, item.id)).run();
      close();
    }
  });
}
