import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  createItem,
  deletePrice,
  getItem,
  getPrice,
  insertPrice,
  listPriceHistory,
  listPricesForDedup,
  listTrashedPrices,
  purgePrice,
  restorePrice,
  updatePrice,
} from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

let connection: ReturnType<typeof openDb>;

beforeEach(() => {
  connection = openDb(":memory:");
});

afterEach(() => connection.close());

function itemFixture() {
  const parsed = validateItemInput({ category: "CONSOLE", name: "복구 시험 기기", condition: "GOOD" });
  if (!parsed.ok) throw new Error("Invalid item fixture");
  const item = getItem(connection.db, false, createItem(connection.db, false, parsed.value));
  if (!item) throw new Error("Missing item fixture");
  return item;
}

function priceInput(amount = "10000") {
  const parsed = validatePriceInput(
    { priceType: "ASKING", amount, sourceName: "시험 장터", checkedDate: "2026-11-01", memo: "직접 입력한 메모" },
    { route: "MANUAL", today: "2026-11-29" },
  );
  if (!parsed.ok) throw new Error("Invalid price fixture");
  return parsed.value;
}

describe("가격 수정 복구", () => {
  it.each(["trashed", "purged", "other-item"] as const)("rejects an unavailable %s price without changing records or history", (state) => {
    // Given
    const item = itemFixture();
    const owner = state === "other-item" ? itemFixture() : item;
    const saved = insertPrice(connection.db, owner, priceInput(), "MANUAL");
    if (!saved.ok) throw new Error("Missing price fixture");
    if (state !== "other-item") deletePrice(connection.db, owner.id, saved.id);
    if (state === "purged") {
      const [row] = listTrashedPrices(connection.db, false, saved.id);
      purgePrice(connection.db, false, saved.id, row!.revision);
    }
    const records = listPricesForDedup(connection.db, owner.id);

    // When
    const result = updatePrice(connection.db, item, saved.id, priceInput("17000"));

    // Then
    expect(result).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(listPricesForDedup(connection.db, owner.id)).toEqual(records);
    expect(listPriceHistory(connection.db, owner.id).size).toBe(0);
  });

  it("saves retained edits after the original price is restored", () => {
    // Given
    const item = itemFixture();
    const saved = insertPrice(connection.db, item, priceInput(), "MANUAL");
    if (!saved.ok) throw new Error("Missing price fixture");
    deletePrice(connection.db, item.id, saved.id);
    restorePrice(connection.db, false, saved.id);
    const edits = priceInput("17000");

    // When
    const result = updatePrice(connection.db, item, saved.id, edits);

    // Then
    expect(result).toEqual({ ok: true, id: saved.id });
    expect(getPrice(connection.db, item.id, saved.id)).toMatchObject({ amountMinor: 17000, memo: edits.memo });
    expect(listPriceHistory(connection.db, item.id).get(saved.id)).toEqual([
      expect.objectContaining({ amountMinor: 10000 }),
    ]);
  });
});
