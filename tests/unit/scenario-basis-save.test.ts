import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { createItem, deletePrice, getItem, insertPrice, listScenarios, listTrashedPrices, purgePrice, scenarioEditRevision, scenarioRemovalRevision, setPriceIncluded, setPrimaryScenario, trashItem, updatePrice } from "@/lib/db/repo";
import { saveScenarioWithBasis } from "@/lib/db/scenario-save";
import { validateItemInput } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";
import { basisRevision } from "@/lib/domain/scenario";

const TODAY = "2026-11-29";
const COSTS = { feeMode: "AMOUNT", feeAmount: 0, feeRateBp: null, shipping: 0, packing: 0, transport: 0, expectedMinutes: null, memo: null } as const;
let connection: ReturnType<typeof openDb>;

beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => { connection.close(); });

function itemFixture() {
  const { db } = connection;
  const input = validateItemInput({ category: "CONSOLE", name: "게임기", condition: "GOOD" });
  if (!input.ok) throw new Error("Invalid item fixture");
  return getItem(db, false, createItem(db, false, input.value))!;
}

function priceFixture(overrides: Parameters<typeof validatePriceInput>[0] = {}) {
  const result = validatePriceInput({
    priceType: "BUYBACK_QUOTE", amount: "13000", sourceName: "장터", checkedDate: TODAY, memo: "매장 견적", ...overrides,
  }, { route: "MANUAL", today: TODAY });
  if (!result.ok) throw new Error("Invalid price fixture");
  return result.value;
}

type Target = Omit<Parameters<typeof saveScenarioWithBasis>[1], "expectedRevision"> & { expectedRevision?: string };
type Basis = Parameters<typeof saveScenarioWithBasis>[2]["basis"];

function save(target: Target, basis: Basis, costOverrides: { saleAmount?: number; shipping?: number } = {}) {
  const current = listScenarios(connection.db, target.itemId).find(row => row.id === target.scenarioId);
  const expectedRevision = target.expectedRevision ?? (current ? scenarioEditRevision(current) : "");
  return saveScenarioWithBasis(connection.db, { ...target, expectedRevision }, { ...COSTS, saleAmount: 9999, channel: "", basis, ...costOverrides }, TODAY);
}

function savedQuote() {
  const { db } = connection;
  const item = itemFixture();
  const price = priceFixture();
  const inserted = insertPrice(db, item, price, "MANUAL");
  if (!inserted.ok) throw new Error("Missing price fixture");
  const basis = { kind: "record", id: inserted.id, revision: basisRevision(price.priceType, price.amountMinor), confirmed: false } as const;
  const target = { itemId: item.id, isDemo: false, scenarioId: null, method: "BUYBACK" } as const;
  expect(save(target, basis)).toMatchObject({ ok: true });
  const initial = listScenarios(db, item.id)[0]!;
  return { item, price, basis, initial, target: { ...target, scenarioId: initial.id } };
}

describe("판매 계산의 기준 자료 명시 확인", () => {
  it("기준 계산 지정은 비용 편집을 허용하고, 비용이 바뀐 뒤의 예전 초안은 막는다", () => {
    const { initial, target, basis } = savedQuote();
    const opened = { ...target, expectedRevision: scenarioEditRevision(initial) };
    setPrimaryScenario(connection.db, target.itemId, initial.id);
    const saved = save(opened, basis, { shipping: 3500 });
    const current = listScenarios(connection.db, target.itemId)[0]!;
    expect(saved).toMatchObject({ ok: true, id: initial.id, removalRevision: scenarioRemovalRevision(current) });
    expect(save(opened, basis, { shipping: 1000 })).toMatchObject({ ok: false, stale: true });
    expect(listScenarios(connection.db, target.itemId)).toMatchObject([{ shipping: 3500, isPrimary: true }]);
  });

  it("가격 변경을 새로 확인하지 않고 저장하면 이전 금액과 비용을 유지한다", () => {
    const { db } = connection;
    const { item, price, initial, target, basis } = savedQuote();
    expect(initial.saleAmount).toBe(13000);
    updatePrice(db, item, basis.id, { ...price, amountMinor: 15000 });

    expect(save(target, basis, { shipping: 1700 })).toMatchObject({ ok: false, field: "basisPriceRecordId", refresh: true });
    expect(listScenarios(db, item.id)).toEqual([initial]);

    expect(save(target, { ...basis, revision: basisRevision(price.priceType, 15000), confirmed: true }, { shipping: 1700 })).toMatchObject({ ok: true });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 15000, basisPriceRecordId: basis.id, shipping: 1700 }]);
  });

  it.each([
    ["만료 견적", { quoteValidUntil: "2026-11-28" }, "유효기간"],
    ["외화 견적", { currency: "USD" }, "원화"],
    ["방식이 다른 기준", { priceType: "ASKING" }, "판매 방식"],
  ] as const)("%s으로 바뀐 기준은 다시 저장할 수 없다", (_, patch, reason) => {
    const { db } = connection;
    const { item, price, basis, initial, target } = savedQuote();
    updatePrice(db, item, basis.id, { ...price, ...patch });

    expect(save(target, basis)).toMatchObject({ ok: false, message: expect.stringContaining(reason) });
    expect(listScenarios(db, item.id)).toEqual([initial]);
  });

  it("휴지통과 완전 삭제를 감지하고, 유효한 새 수동 입력을 명시해야 기준을 해제한다", () => {
    const { db } = connection;
    const { item, basis, initial, target } = savedQuote();
    deletePrice(db, item.id, basis.id);
    expect(save(target, basis)).toMatchObject({ ok: false, message: expect.stringContaining("찾을 수 없습니다") });
    expect(listScenarios(db, item.id)).toEqual([initial]);

    purgePrice(db, false, basis.id, listTrashedPrices(db, false, basis.id)[0]!.revision);
    expect(save(target, { ...basis, id: null })).toMatchObject({ ok: false, field: "basisPriceRecordId" });
    expect(save(target, { kind: "manual", confirmed: false })).toMatchObject({ ok: false, field: "basisPriceRecordId" });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 13000, basisPriceRecordId: null, basisPriceType: "BUYBACK_QUOTE" }]);

    expect(save(target, { kind: "manual", confirmed: true }, { saleAmount: 11000 })).toMatchObject({ ok: true });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 11000, basisPriceRecordId: null, basisPriceType: null }]);
  });

  it("비교에서 제외한 자료를 기준으로 고르는 기존 동작은 유지한다", () => {
    const { db } = connection;
    const { item, basis, target } = savedQuote();
    setPriceIncluded(db, item.id, basis.id, false);
    expect(save(target, basis)).toMatchObject({ ok: true });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 13000, basisPriceRecordId: basis.id }]);

    trashItem(db, false, item.id);
    expect(save(target, basis)).toMatchObject({ ok: false, message: expect.stringContaining("휴지통") });
  });

  it("다른 화면에서 계산의 기준을 바꾼 뒤에는 예전 입력이 자동으로 기준을 되돌리지 않는다", () => {
    const { db } = connection;
    const { item, basis, target } = savedQuote();
    expect(save(target, { kind: "manual", confirmed: true }, { saleAmount: 11000 })).toMatchObject({ ok: true });
    expect(save(target, basis)).toMatchObject({ ok: false, field: "basisPriceRecordId" });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 11000, basisPriceRecordId: null }]);

    expect(save(target, { ...basis, confirmed: true })).toMatchObject({ ok: true });
    expect(save(target, { kind: "manual", confirmed: false }, { saleAmount: 11000 })).toMatchObject({ ok: false, field: "basisPriceRecordId" });
    expect(listScenarios(db, item.id)).toMatchObject([{ saleAmount: 13000, basisPriceRecordId: basis.id }]);
  });
});
