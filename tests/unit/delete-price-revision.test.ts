import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  createItem, deletePrice, deleteReviewedPrices, getItem, getPrice, insertPrice,
  listPriceHistory, listPricesForDedup, listTrashedPrices, priceDeleteRevision, priceEditRevision,
  recheckReviewedPrices, setPriceIncluded, trashItem, updatePrice,
} from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

let directory: string;
let first: ReturnType<typeof openDb>;
let second: ReturnType<typeof openDb>;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "resale-delete-revision-"));
  first = openDb(path.join(directory, "test.db"));
  second = openDb(path.join(directory, "test.db"));
});
afterEach(() => {
  second.close();
  first.close();
  rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const input = validateItemInput({ category: "CONSOLE", name: "삭제 원본 확인", condition: "GOOD" });
  if (!input.ok) throw new Error("Invalid item");
  const item = getItem(first.db, false, createItem(first.db, false, input.value))!;
  const priceInput = validatePriceInput({ priceType: "ASKING", sourceName: "장터", amount: "10000", checkedDate: "2026-11-01" }, { route: "MANUAL", today: "2026-12-11" });
  if (!priceInput.ok) throw new Error("Invalid price");
  const prices = [1, 2].map(() => {
    const saved = insertPrice(first.db, item, priceInput.value, "MANUAL");
    if (!saved.ok) throw new Error("Missing price");
    return getPrice(first.db, item.id, saved.id)!;
  });
  return { item, prices, selected: prices.map((price) => ({ id: price.id, revision: priceDeleteRevision(price) })) };
}

it.each([false, true])("rejects stale %s bulk deletion without changing any record or history and allows reviewed retry", (bulk) => {
  const { item, prices, selected } = fixture();
  const changed = prices[1]!;
  expect(updatePrice(second.db, item, changed.id, { ...changed, amountMinor: 18000, checkedDate: "2026-12-11" })).toEqual({ ok: true, id: changed.id });
  const before = listPricesForDedup(second.db, item.id);
  const history = listPriceHistory(second.db, item.id);

  expect(deleteReviewedPrices(first.db, item, bulk ? selected : [selected[1]!])).toEqual({ ok: false, reason: "CHANGED" });
  expect(listPricesForDedup(second.db, item.id)).toEqual(before);
  expect(listPriceHistory(second.db, item.id)).toEqual(history);
  expect(listTrashedPrices(second.db, false)).toHaveLength(0);

  const reviewed = (bulk ? before : before.filter((price) => price.id === changed.id)).map((price) => ({ id: price.id, revision: priceDeleteRevision(price) }));
  expect(deleteReviewedPrices(first.db, item, reviewed)).toEqual({ ok: true, deleted: bulk ? 2 : 1 });
  expect(listTrashedPrices(second.db, false)).toHaveLength(bulk ? 2 : 1);
  expect(listTrashedPrices(second.db, false, changed.id)[0]).toMatchObject({ p: { amountMinor: 18000 }, historyCount: 1 });
  expect(getPrice(second.db, item.id, prices[0]!.id) !== undefined).toBe(!bulk);
});

it.each(["missing-revision", "malformed-revision", "edit-revision", "deleted-price", "deleted-item", "wrong-item", "wrong-mode"] as const)("rejects the whole selection for %s", (state) => {
  const { item, prices, selected } = fixture();
  if (state === "missing-revision") selected[1]!.revision = "";
  if (state === "malformed-revision") selected[1]!.revision = "invalid";
  if (state === "edit-revision") selected[1]!.revision = priceEditRevision(prices[1]!);
  if (state === "deleted-price") deletePrice(second.db, item.id, prices[1]!.id);
  if (state === "deleted-item") trashItem(second.db, false, item.id);
  const scope = state === "wrong-item" ? fixture().item : state === "wrong-mode" ? { ...item, isDemo: true } : item;
  const before = listPricesForDedup(second.db, item.id);
  const history = listPriceHistory(second.db, item.id);

  expect(deleteReviewedPrices(first.db, scope, selected)).toEqual({ ok: false, reason: state.endsWith("revision") ? "CHANGED" : "NOT_FOUND" });
  expect(listPricesForDedup(second.db, item.id)).toEqual(before);
  expect(listPriceHistory(second.db, item.id)).toEqual(history);
});

it.each([false, true])("rejects stale comparison inclusion for bulk=%s and allows deletion after review", (bulk) => {
  const { item, prices } = fixture();
  const changed = prices[1]!;
  setPriceIncluded(first.db, item.id, changed.id, false);
  const reviewed = listPricesForDedup(first.db, item.id).map((price) => ({ id: price.id, revision: priceDeleteRevision(price) }));
  setPriceIncluded(second.db, item.id, changed.id, true);
  const before = listPricesForDedup(second.db, item.id);
  expect(deleteReviewedPrices(first.db, item, bulk ? reviewed : reviewed.filter(({ id }) => id === changed.id))).toEqual({ ok: false, reason: "CHANGED" });
  expect(listPricesForDedup(second.db, item.id)).toEqual(before);
  expect(listPriceHistory(second.db, item.id).size).toBe(0);
  const latest = (bulk ? before : before.filter(({ id }) => id === changed.id)).map((price) => ({ id: price.id, revision: priceDeleteRevision(price) }));
  expect(deleteReviewedPrices(first.db, item, latest)).toEqual({ ok: true, deleted: bulk ? 2 : 1 });
});

it("keeps edit and recheck revisions valid after a comparison inclusion change", () => {
  const { item, prices } = fixture();
  const price = prices[0]!;
  const revision = priceEditRevision(price);
  setPriceIncluded(second.db, item.id, price.id, false);
  expect(priceEditRevision(getPrice(first.db, item.id, price.id)!)).toBe(revision);
  expect(updatePrice(first.db, item, price.id, { ...price, memo: "확인 메모" }, revision)).toEqual({ ok: true, id: price.id });
  const other = prices[1]!;
  setPriceIncluded(second.db, item.id, other.id, false);
  expect(recheckReviewedPrices(first.db, item, [{ id: other.id, revision: priceEditRevision(other) }], "2026-12-11")).toEqual({ ok: true, updated: 1 });
  expect(prices.map(({ id }) => getPrice(first.db, item.id, id)?.includedInComparison)).toEqual([false, false]);
});
