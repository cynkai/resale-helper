import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  createItem, deletePrice, deleteSaleResult, getItem, getPrice, insertPrice, itemEditRevision,
  listPriceHistory, listPrices, priceEditRevision, priceTargetRevision, recheckPrice, restoreItem, restorePrice,
  saveManualPrice, setPriceIncluded, trashItem,
  updateItem, updatePrice, upsertSaleResult,
} from "@/lib/db/repo";
import { items, priceRecords, type Item } from "@/lib/db/schema";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

let directory: string;
let first: ReturnType<typeof openDb>;
let second: ReturnType<typeof openDb>;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "resale-edit-conflict-"));
  const file = path.join(directory, "test.db");
  first = openDb(file);
  second = openDb(file);
});
afterEach(() => {
  second.close();
  first.close();
  rmSync(directory, { recursive: true, force: true });
});

function newItem() {
  const input = validateItemInput({ category: "BOOK", name: "책", condition: "GOOD", status: "LISTED" });
  if (!input.ok) throw new Error("물건 테스트 입력 오류");
  return getItem(first.db, false, createItem(first.db, false, input.value))!;
}

function priceInput() {
  const input = validatePriceInput({ priceType: "ASKING", amount: "10000", sourceName: "장터", checkedDate: "2026-11-01" },
    { route: "MANUAL", today: "2026-11-29" });
  if (!input.ok) throw new Error("가격 테스트 입력 오류");
  return input.value;
}

function newPrice(item: Item) {
  const saved = insertPrice(first.db, item, priceInput(), "MANUAL");
  if (!saved.ok) throw new Error("가격 테스트 자료 생성 실패");
  return getPrice(first.db, item.id, saved.id)!;
}

describe("수정 폼의 원본 확인", () => {
  it("가격 비교 대상은 번호·모드와 상품 식별정보, 구성·하자와 도서 세부 상태까지 구분한다", () => {
    const item = newItem();
    const original = priceTargetRevision(item);
    const changes: Partial<Item>[] = [
      { id: item.id + 1 }, { isDemo: true }, { category: "CONSOLE" }, { name: "새 이름" },
      { identifier: "9780306406157" }, { condition: "FAIR" }, { components: "해설집" }, { defects: "표지 손상" },
      { author: "저자" }, { publisher: "출판사" }, { edition: "2판" }, { hasWriting: "NO" },
      { hasUnderline: "YES" }, { hasDamage: "NO" }, { hasSupplement: "YES" },
    ];
    for (const change of changes) {
      expect(priceTargetRevision({ ...item, ...change }), JSON.stringify(change)).not.toBe(original);
    }
  });

  it("물건의 판본이 바뀌면 같은 초에도 가격을 추가하거나 수정하지 않고 이전 금액 이력도 보존한다", () => {
    const item = newItem();
    const price = newPrice(item);
    const target = { itemId: item.id, isDemo: false, targetRevision: priceTargetRevision(item), priceId: null, editRevision: "" };
    const edit = { ...target, priceId: price.id, editRevision: priceEditRevision(price) };
    const next = { ...priceInput(), amountMinor: 15000 };
    second.db.update(items).set({ edition: "개정 2판" }).where(eq(items.id, item.id)).run();
    const latest = getItem(first.db, false, item.id)!;
    expect(latest.updatedAt).toBe(item.updatedAt);
    for (const form of [target, edit]) {
      expect(saveManualPrice(first.db, form, next)).toEqual({ ok: false, reason: "ITEM_CHANGED" });
    }
    expect(listPrices(second.db, item.id)).toEqual([price]);
    expect(listPriceHistory(second.db, item.id).size).toBe(0);

    const reviewed = { ...edit, targetRevision: priceTargetRevision(latest) };
    expect(saveManualPrice(first.db, reviewed, next)).toEqual({ ok: true, id: price.id });
    expect(saveManualPrice(first.db, reviewed, priceInput())).toEqual({ ok: false, reason: "CHANGED" });
    expect(listPriceHistory(second.db, item.id).get(price.id)?.map(row => row.amountMinor)).toEqual([10000]);
    expect(getPrice(second.db, item.id, price.id)?.amountMinor).toBe(15000);
  });

  it("대상 확인값이 없거나 다른 물건·모드·휴지통이면 저장하지 않고, 복원 후 판매 상태나 구입가만 바뀌면 허용한다", () => {
    const item = newItem();
    const target = { itemId: item.id, isDemo: false, targetRevision: priceTargetRevision(item), priceId: null, editRevision: "" };
    const input = priceInput();
    for (const change of [{ targetRevision: "" }, { itemId: newItem().id }]) {
      expect(saveManualPrice(first.db, { ...target, ...change }, input)).toEqual({ ok: false, reason: "ITEM_CHANGED" });
    }
    expect(saveManualPrice(first.db, { ...target, isDemo: true }, input)).toEqual({ ok: false, reason: "ITEM_MISSING" });
    trashItem(second.db, false, item.id);
    expect(saveManualPrice(first.db, target, input)).toEqual({ ok: false, reason: "ITEM_MISSING" });
    restoreItem(second.db, false, item.id);
    updateItem(second.db, false, item.id, { ...item, memo: "보관 중", purchaseAmount: 0, purchaseDate: "2026-10-01", status: "OWNED" });
    expect(saveManualPrice(first.db, target, input).ok).toBe(true);
    expect(listPrices(second.db, item.id)).toMatchObject([{ amountMinor: 10000, inputRoute: "MANUAL" }]);
  });

  it("다른 창에서 가격을 다시 확인하면 오래된 메모 수정이 확인일을 되돌리거나 이력을 추가하지 않는다", () => {
    const item = newItem();
    const price = newPrice(item);
    const revision = priceEditRevision(price);
    expect(recheckPrice(second.db, item.id, price.id, "2026-11-28")).toBe(true);
    expect(updatePrice(first.db, item, price.id, { ...price, memo: "메모 수정" }, revision)).toEqual({ ok: false, reason: "CHANGED" });
    expect(getPrice(first.db, item.id, price.id)).toMatchObject({ checkedDate: "2026-11-28", memo: null });
    expect(listPriceHistory(first.db, item.id).get(price.id)?.map((row) => row.checkedDate)).toEqual(["2026-11-01"]);
  });

  it("같은 시각에 변경된 물건을 보호하고 다른 물건이나 모드의 원본으로 수정할 수 없다", () => {
    const item = newItem();
    const copy = newItem();
    const revision = itemEditRevision(item);
    second.db.update(items).set({ purchaseAmount: 0 }).where(eq(items.id, item.id)).run();
    const latest = getItem(first.db, false, item.id)!;
    expect(latest.updatedAt).toBe(item.updatedAt);
    expect(updateItem(first.db, false, item.id, { ...item, name: "내 수정" }, revision)).toEqual({ ok: false, reason: "CHANGED" });
    expect(updateItem(first.db, false, copy.id, item, revision)).toEqual({ ok: false, reason: "CHANGED" });
    expect(updateItem(first.db, true, item.id, item, revision)).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(getItem(second.db, false, item.id)).toEqual(latest);
    expect(updateItem(first.db, false, item.id, { ...latest, name: "현재 값에 반영" }, itemEditRevision(latest))).toEqual({ ok: true });
    expect(getItem(second.db, false, item.id)).toMatchObject({ name: "현재 값에 반영", purchaseAmount: 0 });
  });

  it("판매 결과가 있는 물건은 SOLD를 유지하고, 취소된 판매를 이전 수정 폼으로 되살릴 수 없다", () => {
    const item = newItem();
    const sale = upsertSaleResult(second.db, false, item.id, { channel: "장터", soldDate: "2026-11-10", amount: 9000, costTotal: 0, minutesSpent: null, memo: null });
    if (!sale.ok) throw new Error("판매 결과 생성 실패");
    expect(updateItem(first.db, false, item.id, item, itemEditRevision(item))).toEqual({ ok: false, reason: "CHANGED" });
    const sold = getItem(first.db, false, item.id)!;
    expect(updateItem(first.db, false, item.id, { ...sold, status: "LISTED" }, itemEditRevision(sold))).toEqual({ ok: true });
    expect(getItem(first.db, false, item.id)?.status).toBe("SOLD");
    expect(deleteSaleResult(second.db, false, item.id, sale.revision, "LISTED")).toEqual({ ok: true });
    expect(updateItem(first.db, false, item.id, sold, itemEditRevision(sold))).toEqual({ ok: false, reason: "CHANGED" });
    expect(getItem(second.db, false, item.id)?.status).toBe("LISTED");
  });

  it("가격이 바뀐 뒤에는 이전 수정이 금액이나 이력을 덮어쓰지 않는다", () => {
    const item = newItem();
    const price = newPrice(item);
    const revision = priceEditRevision(price);
    expect(updatePrice(second.db, item, price.id, { ...price, amountMinor: 12000 }, revision)).toEqual({ ok: true, id: price.id });
    // 같은 초에 두 번 저장하는 상황을 재현한다.
    second.db.update(priceRecords).set({ updatedAt: price.updatedAt }).where(eq(priceRecords.id, price.id)).run();
    expect(updatePrice(first.db, item, price.id, { ...price, memo: "이전 초안" }, revision)).toEqual({ ok: false, reason: "CHANGED" });
    const latest = getPrice(first.db, item.id, price.id)!;
    expect(latest).toMatchObject({ amountMinor: 12000, memo: null });
    expect(listPriceHistory(first.db, item.id).get(price.id)?.map((r) => r.amountMinor)).toEqual([10000]);
    expect(updatePrice(first.db, item, price.id, { ...latest, memo: "확인한 값에 반영" }, priceEditRevision(latest))).toEqual({ ok: true, id: price.id });
    expect(listPriceHistory(second.db, item.id).get(price.id)).toHaveLength(1);
  });

  it("휴지통·모드·소유 물건을 확인하고 복원 후에는 비용 비교 포함 여부와 판매 방법 선택을 보존한다", () => {
    const item = newItem();
    const other = newItem();
    const price = newPrice(item);
    const itemVersion = itemEditRevision(item);
    const priceVersion = priceEditRevision(price);
    trashItem(second.db, false, item.id);
    expect(updatePrice(first.db, item, price.id, price, priceVersion)).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(updateItem(first.db, false, item.id, item, itemVersion)).toEqual({ ok: false, reason: "NOT_FOUND" });
    restoreItem(second.db, false, item.id);
    deletePrice(second.db, item.id, price.id);
    expect(updatePrice(first.db, item, price.id, price, priceVersion)).toEqual({ ok: false, reason: "NOT_FOUND" });
    restorePrice(second.db, false, price.id);
    expect(updatePrice(first.db, other, price.id, price, priceVersion)).toEqual({ ok: false, reason: "NOT_FOUND" });
    expect(updatePrice(first.db, { ...item, isDemo: true }, price.id, price, priceVersion)).toEqual({ ok: false, reason: "NOT_FOUND" });
    setPriceIncluded(second.db, item.id, price.id, false);
    second.db.update(items).set({ chosenMethod: "DIRECT", updatedAt: "2026-11-29 12:00:00" }).where(eq(items.id, item.id)).run();
    expect(updateItem(first.db, false, item.id, { ...item, name: "복원한 책" }, itemVersion)).toEqual({ ok: true });
    expect(updatePrice(first.db, item, price.id, { ...price, amountMinor: 8000 }, priceVersion)).toEqual({ ok: true, id: price.id });
    expect(getItem(second.db, false, item.id)).toMatchObject({ name: "복원한 책", chosenMethod: "DIRECT" });
    expect(getPrice(second.db, item.id, price.id)).toMatchObject({ amountMinor: 8000, includedInComparison: false });
  });
});
