import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  createItem, deletePrice, getItem, getPrice, insertPrice, listPriceHistory,
  listPricesForDedup, priceEditRevision, setPriceIncluded, setReviewedPricesIncluded,
  trashItem, updatePrice,
} from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

let directory: string;
let first: ReturnType<typeof openDb>;
let second: ReturnType<typeof openDb>;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "resale-comparison-revision-"));
  first = openDb(path.join(directory, "test.db"));
  second = openDb(path.join(directory, "test.db"));
});
afterEach(() => {
  second.close();
  first.close();
  rmSync(directory, { recursive: true, force: true });
});

function fixture(included = true) {
  const input = validateItemInput({ category: "CONSOLE", name: "비교 원본 확인", condition: "GOOD" });
  if (!input.ok) throw new Error("Invalid item");
  const item = getItem(first.db, false, createItem(first.db, false, input.value))!;
  const priceInput = validatePriceInput({ priceType: "ASKING", sourceName: "장터", amount: "10000", checkedDate: "2026-11-01" }, { route: "MANUAL", today: "2026-12-11" });
  if (!priceInput.ok) throw new Error("Invalid price");
  const prices = [1, 2].map(() => {
    const saved = insertPrice(first.db, item, priceInput.value, "MANUAL");
    if (!saved.ok) throw new Error("Missing price");
    setPriceIncluded(first.db, item.id, saved.id, included);
    return getPrice(first.db, item.id, saved.id)!;
  });
  return { item, prices, selected: prices.map((price) => ({ id: price.id, revision: priceEditRevision(price) })) };
}

for (const included of [false, true]) {
  for (const bulk of [false, true]) {
    it.each(["amount", "source", "date", "memo"] as const)(`rejects stale %s for included=${included}, bulk=${bulk}, then accepts reviewed retry`, (field) => {
      const { item, prices, selected } = fixture(!included);
      const changed = prices[1]!;
      const edits = { amount: { amountMinor: 18000 }, source: { sourceName: "다른 장터" }, date: { checkedDate: "2026-12-10" }, memo: { memo: "새 조건" } };
      expect(updatePrice(second.db, item, changed.id, { ...changed, ...edits[field] })).toEqual({ ok: true, id: changed.id });
      const before = listPricesForDedup(second.db, item.id);
      const history = listPriceHistory(second.db, item.id);
      expect(setReviewedPricesIncluded(first.db, item, bulk ? selected : [selected[1]!], included)).toEqual({ ok: false, reason: "CHANGED" });
      expect(listPricesForDedup(second.db, item.id)).toEqual(before);
      expect(listPriceHistory(second.db, item.id)).toEqual(history);
      const reviewed = (bulk ? before : before.filter(({ id }) => id === changed.id)).map((price) => ({ id: price.id, revision: priceEditRevision(price) }));
      expect(setReviewedPricesIncluded(first.db, item, reviewed, included)).toEqual({ ok: true, updated: bulk ? 2 : 1 });
      expect(getPrice(second.db, item.id, changed.id)?.includedInComparison).toBe(included);
      expect(getPrice(second.db, item.id, prices[0]!.id)?.includedInComparison).toBe(bulk ? included : !included);
      expect(listPriceHistory(second.db, item.id)).toEqual(history);
    });
  }

  it.each(["missing-revision", "malformed-revision", "deleted-price", "deleted-item", "wrong-item", "wrong-mode"] as const)(`rejects whole selection for %s, included=${included}`, (state) => {
    const { item, prices, selected } = fixture(!included);
    if (state === "missing-revision") selected[1]!.revision = "";
    if (state === "malformed-revision") selected[1]!.revision = "invalid";
    if (state === "deleted-price") deletePrice(second.db, item.id, prices[1]!.id);
    if (state === "deleted-item") trashItem(second.db, false, item.id);
    const scope = state === "wrong-item" ? fixture().item : state === "wrong-mode" ? { ...item, isDemo: true } : item;
    const before = listPricesForDedup(second.db, item.id);
    const history = listPriceHistory(second.db, item.id);
    expect(setReviewedPricesIncluded(first.db, scope, selected, included)).toEqual({ ok: false, reason: state.endsWith("revision") ? "CHANGED" : "NOT_FOUND" });
    expect(listPricesForDedup(second.db, item.id)).toEqual(before);
    expect(listPriceHistory(second.db, item.id)).toEqual(history);
  });

  it(`preserves already-applied choices and writes only pending choices, included=${included}`, () => {
    const { item, prices, selected } = fixture(!included);
    const changed = prices[1]!;
    setPriceIncluded(second.db, item.id, changed.id, included);
    expect(updatePrice(second.db, item, changed.id, { ...changed, amountMinor: 18000 })).toEqual({ ok: true, id: changed.id });
    const before = getPrice(second.db, item.id, changed.id);
    const history = listPriceHistory(second.db, item.id);
    expect(setReviewedPricesIncluded(first.db, item, selected, included)).toEqual({ ok: true, updated: 1 });
    expect(getPrice(second.db, item.id, changed.id)).toEqual(before);
    expect(listPriceHistory(second.db, item.id)).toEqual(history);
    const after = listPricesForDedup(second.db, item.id);
    expect(setReviewedPricesIncluded(first.db, item, selected, included)).toEqual({ ok: true, updated: 0 });
    expect(listPricesForDedup(second.db, item.id)).toEqual(after);
  });
}
