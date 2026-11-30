import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openDb } from "@/lib/db/client";
import { priceRecords } from "@/lib/db/schema";
import { createItem, deletePrice, getItem, getPrice, insertPrice, listPriceHistory, priceEditRevision, recheckReviewedPrices, trashItem, updatePrice } from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

let connection: ReturnType<typeof openDb>;
beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => connection.close());

function fixture() {
  const parsed = validateItemInput({ category: "CONSOLE", name: "재확인 시험", condition: "GOOD" });
  if (!parsed.ok) throw new Error("Invalid fixture");
  const item = getItem(connection.db, false, createItem(connection.db, false, parsed.value));
  if (!item) throw new Error("Missing item");
  const input = validatePriceInput({ priceType: "ASKING", sourceName: "시험", amount: "10000", checkedDate: "2026-11-01" }, { route: "MANUAL", today: "2026-11-30" });
  if (!input.ok) throw new Error("Invalid price");
  const prices = [1, 2].map(() => {
    const saved = insertPrice(connection.db, item, input.value, "MANUAL");
    if (!saved.ok) throw new Error("Missing price");
    const price = getPrice(connection.db, item.id, saved.id);
    if (!price) throw new Error("Missing price");
    return price;
  });
  return { item, prices, selected: prices.map((price) => ({ id: price.id, revision: priceEditRevision(price) })) };
}

it.each([
  { amountMinor: 18000 }, { sourceName: "바뀐 출처" }, { externalId: "다른 매물" }, { checkedDate: "2026-11-20" },
])("aborts every selected record when displayed evidence changes: %j", (change) => {
  // Given
  const { item, prices, selected } = fixture();
  const changed = prices[1];
  if (!changed) throw new Error("Missing fixture");
  connection.db.update(priceRecords).set(change).where(eq(priceRecords.id, changed.id)).run();
  // When
  const result = recheckReviewedPrices(connection.db, item, selected, "2026-11-30");
  // Then
  expect(result).toEqual({ ok: false, reason: "CHANGED" });
  expect(listPriceHistory(connection.db, item.id).size).toBe(0);
  expect(prices.map((p) => getPrice(connection.db, item.id, p.id)?.checkedDate)).toEqual(["2026-11-01", "checkedDate" in change ? change.checkedDate : "2026-11-01"]);
});

it.each(["deleted-price", "deleted-item", "wrong-item", "wrong-mode"] as const)("rejects unavailable scope: %s", (state) => {
  // Given
  const { item, prices, selected } = fixture();
  const first = prices[0];
  if (!first) throw new Error("Missing fixture");
  if (state === "deleted-price") deletePrice(connection.db, item.id, first.id);
  if (state === "deleted-item") trashItem(connection.db, false, item.id);
  const scope = state === "wrong-item" ? fixture().item : state === "wrong-mode" ? { ...item, isDemo: true } : item;
  // When
  const result = recheckReviewedPrices(connection.db, scope, selected, "2026-11-30");
  // Then
  expect(result).toEqual({ ok: false, reason: "NOT_FOUND" });
  expect(listPriceHistory(connection.db, item.id).size).toBe(0);
});

it("rechecks fresh single and bulk records and retries without duplicating history", () => {
  // Given
  const { item, prices, selected } = fixture();
  const first = selected[0];
  if (!first) throw new Error("Missing fixture");
  expect(recheckReviewedPrices(connection.db, item, [first], "2026-11-30")).toEqual({ ok: true, updated: 1 });
  // When
  const result = recheckReviewedPrices(connection.db, item, selected, "2026-11-30");
  // Then
  expect(result).toEqual({ ok: true, updated: 1 });
  expect(prices.map((p) => getPrice(connection.db, item.id, p.id)?.checkedDate)).toEqual(["2026-11-30", "2026-11-30"]);
  expect(prices.map((p) => listPriceHistory(connection.db, item.id).get(p.id)?.length)).toEqual([1, 1]);
  expect(recheckReviewedPrices(connection.db, item, selected, "2026-11-30")).toEqual({ ok: true, updated: 0 });
});

it("accepts current evidence after review and preserves previous price history", () => {
  // Given
  const { item, prices } = fixture();
  const first = prices[0];
  if (!first) throw new Error("Missing fixture");
  updatePrice(connection.db, item, first.id, { ...first, amountMinor: 18000 });
  const current = getPrice(connection.db, item.id, first.id);
  if (!current) throw new Error("Missing current price");
  // When
  const result = recheckReviewedPrices(connection.db, item, [{ id: current.id, revision: priceEditRevision(current) }], "2026-11-30");
  // Then
  expect(result).toEqual({ ok: true, updated: 1 });
  expect(listPriceHistory(connection.db, item.id).get(first.id)?.map((p) => p.amountMinor)).toEqual([10000, 18000]);
});
