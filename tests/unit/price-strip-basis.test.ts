import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loadItemView } from "@/app/items/[id]/view";
import { openDb } from "@/lib/db/client";
import { costScenarios, items, postedPrices, priceRecords } from "@/lib/db/schema";

const TODAY = "2026-12-11";
let connection: ReturnType<typeof openDb>;
beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => { connection.close(); });

function fixture() {
  const { db } = connection;
  const item = db.insert(items).values({ name: "분포 기준 확인", category: "CONSOLE", condition: "GOOD" }).returning().get();
  const price = db.insert(priceRecords).values({
    itemId: item.id, priceType: "ASKING", amountMinor: 20000,
    sourceName: "기준 장터", checkedDate: TODAY, inputRoute: "MANUAL",
  }).returning().get();
  db.insert(priceRecords).values([22000, 26000].map(amountMinor => ({
    itemId: item.id, priceType: "ASKING" as const, amountMinor,
    sourceName: "다른 장터", checkedDate: TODAY, inputRoute: "MANUAL" as const,
  }))).run();
  const costs = { feeMode: "AMOUNT", feeAmount: 0, packing: 0, transport: 0 } as const;
  const direct = db.insert(costScenarios).values({
    itemId: item.id, method: "DIRECT", channel: "장터", isPrimary: true,
    saleAmount: 20000, basisPriceRecordId: price.id, basisPriceType: "ASKING", shipping: 3000, ...costs,
  }).returning().get();
  db.insert(costScenarios).values({ itemId: item.id, method: "BUYBACK", saleAmount: 10000, shipping: 0, ...costs }).run();
  db.insert(postedPrices).values({ itemId: item.id, postedDate: TODAY, amount: 19000, channel: "장터" }).run();
  return { item, price, direct };
}

describe("가격 분포의 기준 자료 일관성", () => {
  it.each([
    { name: "금액 변경", change: { amountMinor: 24000 } },
    { name: "유형 변경", change: { priceType: "SOLD_LISTING" as const } },
    { name: "외화 변경", change: { currency: "USD" as const } },
    { name: "휴지통 이동", change: { deletedAt: "2026-12-11T00:00:00Z" } },
  ])("$name 후 오래된 예상가 선만 보류한다", ({ change }) => {
    // Given
    const { item, price } = fixture();
    connection.db.update(priceRecords).set(change).where(eq(priceRecords.id, price.id)).run();

    // When
    const view = loadItemView(connection.db, false, item, {}, TODAY, "");

    // Then
    expect(view.issuesByMethod.DIRECT.length).toBeGreaterThan(0);
    expect(view.priceStrip?.markers.map(({ key, amount }) => ({ key, amount }))).toEqual([
      { key: "BREAK_EVEN", amount: 13000 },
      { key: "POSTED", amount: 19000 },
    ]);
  });

  it("최신 기준 금액을 적용하면 저장한 새 예상가 선을 다시 표시한다", () => {
    // Given
    const { item, price, direct } = fixture();
    connection.db.update(priceRecords).set({ amountMinor: 24000 }).where(eq(priceRecords.id, price.id)).run();
    connection.db.update(costScenarios).set({ saleAmount: 24000 }).where(eq(costScenarios.id, direct.id)).run();

    // When
    const view = loadItemView(connection.db, false, item, {}, TODAY, "");

    // Then
    expect(view.priceStrip?.markers.find(marker => marker.key === "SALE")?.amount).toBe(24000);
  });

  it("직접 입력한 예상가는 가격 자료를 고쳐도 유지한다", () => {
    // Given
    const { item, price, direct } = fixture();
    connection.db.update(costScenarios).set({ basisPriceRecordId: null, basisPriceType: null }).where(eq(costScenarios.id, direct.id)).run();
    connection.db.update(priceRecords).set({ amountMinor: 24000 }).where(eq(priceRecords.id, price.id)).run();

    // When
    const view = loadItemView(connection.db, false, item, {}, TODAY, "");

    // Then
    expect(view.priceStrip?.markers.find(marker => marker.key === "SALE")?.amount).toBe(20000);
  });

  it("선택한 다른 판매처의 기준 문제로 정상인 대표 계산 선을 숨기지 않는다", () => {
    // Given
    const { item, price } = fixture();
    const chosen = connection.db.insert(costScenarios).values({
      itemId: item.id, method: "DIRECT", channel: "선택한 장터", saleAmount: 18000,
      basisPriceRecordId: price.id, basisPriceType: "ASKING",
    }).returning().get();

    // When
    const view = loadItemView(connection.db, false, { ...item, chosenMethod: "DIRECT", chosenScenarioId: chosen.id, chosenChannel: chosen.channel }, {}, TODAY, "");

    // Then
    expect(view.chosenSc?.id).toBe(chosen.id);
    expect(view.priceStrip?.markers.find(marker => marker.key === "SALE")?.amount).toBe(20000);
  });
});
