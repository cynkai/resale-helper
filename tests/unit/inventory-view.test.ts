import { expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { inventoryFilterParams, inventoryRows, parseInventoryFilter } from "@/lib/db/inventory";
import { createItem, deleteScenario, getItem, insertPrice, listImportTargets, listScenarios, scenarioRemovalRevision, setChosenMethod, setItemStatus, trashItem, upsertScenario } from "@/lib/db/repo";
import { nextStepHref } from "@/lib/domain/next-step";
import { validateItemInput, type ItemInputRaw } from "@/lib/domain/item-input";
import { validatePriceInput } from "@/lib/domain/price-input";

it("목록과 CSV가 같은 검색 조건을 읽고 필터 이외의 값은 내보내지 않는다", () => {
  const filter = parseInventoryFilter({
    q: ["  물건+상자 %  ", "다른 검색어"], category: "CONSOLE", status: "LISTED", sort: "name", step: "ADD_PRICES", done: "2",
  });
  const params = inventoryFilterParams(filter);
  expect(Object.fromEntries(params)).toEqual({ q: "물건+상자 %", category: "CONSOLE", status: "LISTED", sort: "name", step: "ADD_PRICES" });
  expect(parseInventoryFilter(new URLSearchParams(params.toString()))).toEqual(filter);
  expect(inventoryFilterParams(parseInventoryFilter(new URLSearchParams("category=missing&status=bad&step=other&sort=bad&q=+"))).toString()).toBe("");
});

it("할 일 조건과 화면 정렬을 적용하고 휴지통과 다른 모드 물건을 제외한다", () => {
  const { db, close } = openDb(":memory:");
  try {
    const add = (name: string, fields: ItemInputRaw = {}, isDemo = false) => {
      const input = validateItemInput({ name, category: "CONSOLE", condition: "GOOD", status: "LISTED", ...fields });
      if (!input.ok) throw new Error("Invalid item fixture");
      return createItem(db, isDemo, input.value);
    };
    add("C 점검용 % 물건");
    add("A 점검용 % 물건");
    const hasPrice = add("B 점검용 % 물건");
    add("X 점검용 % 책", { category: "BOOK" });
    add("X 점검용 % 보유", { status: "OWNED" });
    add("X 점검용 일치 안 함");
    add("X 점검용 % 데모", {}, true);
    trashItem(db, false, add("X 점검용 % 휴지통"));
    const today = "2026-11-29";
    const price = validatePriceInput({ priceType: "ASKING", amount: "5000", sourceName: "장터", checkedDate: today }, { route: "MANUAL", today });
    if (!price.ok) throw new Error("Invalid price fixture");
    insertPrice(db, getItem(db, false, hasPrice)!, price.value, "MANUAL");

    const filter = parseInventoryFilter({ q: "점검용 %", category: "CONSOLE", status: "LISTED", sort: "name", step: "ADD_PRICES" });
    const { all, rows } = inventoryRows(db, false, filter);
    expect(all.map(({ item, step }) => [item.name, step])).toEqual([
      ["A 점검용 % 물건", "ADD_PRICES"], ["B 점검용 % 물건", "ENTER_COSTS"], ["C 점검용 % 물건", "ADD_PRICES"],
    ]);
    expect(rows.map(({ item }) => item.name)).toEqual(["A 점검용 % 물건", "C 점검용 % 물건"]);
    expect(inventoryRows(db, true, filter).rows.map(({ item }) => item.name)).toEqual(["X 점검용 % 데모"]);
    expect(inventoryRows(db, false, { ...filter, step: "DONE" }).rows).toEqual([]);
  } finally {
    close();
  }
});

it("분해형으로 저장한 메모도 목록과 CSV에서 찾고 가져오기 대상에는 노출하지 않는다", () => {
  const { db, close } = openDb(":memory:");
  try {
    const name = "무선 장비";
    const input = validateItemInput({ category: "CONSOLE", name, condition: "GOOD", memo: "교환용 케이블".normalize("NFD") });
    if (!input.ok) throw new Error("Invalid item fixture");
    createItem(db, false, input.value);
    const filter = parseInventoryFilter({ q: "케이블" });
    expect(inventoryRows(db, false, filter).rows.map(({ item }) => item.name)).toEqual([name]);
    expect(listImportTargets(db, "케이블")).toEqual([]);
  } finally {
    close();
  }
});

it("가격 자료 없이 직접 입력한 계산도 다음 할 일과 필터에 반영한다", () => {
  const { db, close } = openDb(":memory:");
  try {
    const input = validateItemInput({ category: "CONSOLE", name: "수동 금액 판매 기기", condition: "GOOD" });
    if (!input.ok) throw new Error("Invalid item fixture");
    const id = createItem(db, false, input.value);
    const filter = parseInventoryFilter({});
    const current = () => inventoryRows(db, false, filter).rows[0]!;
    expect(current().step).toBe("ADD_PRICES");
    const scenario = upsertScenario(db, id, "DIRECT", {
      saleAmount: 24000, basisPriceRecordId: null, basisPriceType: null,
      feeMode: "AMOUNT", feeAmount: 0, feeRateBp: null, shipping: 3000,
      packing: 0, transport: 0, expectedMinutes: 30, memo: null,
    });
    expect(current()).toMatchObject({ priceCount: 0, scenarioCount: 1, step: "CHOOSE_METHOD" });
    expect(nextStepHref(id, current().step)).toBe(`/items/${id}#choose`);
    expect(inventoryRows(db, false, { ...filter, step: "ADD_PRICES" }).rows).toEqual([]);
    expect(inventoryRows(db, false, { ...filter, step: "CHOOSE_METHOD" }).rows.map(row => row.item.id)).toEqual([id]);
    expect(setChosenMethod(db, false, id, scenario)).toBe(true);
    expect(current().step).toBe("POST_LISTING");
    expect(nextStepHref(id, current().step)).toBe(`/items/${id}#listing`);
    expect(setItemStatus(db, false, id, "LISTED")).toBe(true);
    expect(current().step).toBe("RECORD_RESULT");
    expect(nextStepHref(id, current().step)).toBe(`/items/${id}#result`);
    const buyback = upsertScenario(db, id, "BUYBACK", {
      saleAmount: 10000, basisPriceRecordId: null, basisPriceType: null,
      feeMode: "AMOUNT", feeAmount: 0, feeRateBp: null, shipping: 0,
      packing: 0, transport: 0, expectedMinutes: 0, memo: null,
    });
    expect(setItemStatus(db, false, id, "OWNED")).toBe(true);
    expect(setChosenMethod(db, false, id, buyback)).toBe(true);
    expect(current().step).toBe("RECORD_RESULT");
    for (const saved of listScenarios(db, id)) {
      expect(deleteScenario(db, false, id, saved.id, scenarioRemovalRevision(saved))).toBe(true);
    }
    expect(current()).toMatchObject({ item: { chosenMethod: "BUYBACK" }, scenarioCount: 0, step: "ADD_PRICES" });
    const today = "2026-12-01";
    const price = validatePriceInput({ priceType: "ASKING", amount: "24000", sourceName: "검증 장터", checkedDate: today }, { route: "MANUAL", today });
    if (!price.ok) throw new Error("Invalid price fixture");
    insertPrice(db, getItem(db, false, id)!, price.value, "MANUAL");
    expect(current().step).toBe("ENTER_COSTS");
  } finally {
    close();
  }
});
