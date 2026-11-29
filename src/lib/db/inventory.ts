import { NEXT_STEP_CODES, nextStep, type NextStepCode } from "../domain/next-step";
import { CATEGORIES, ITEM_STATUSES } from "../domain/types";
import type { Db } from "./client";
import { adjacentItems, ITEM_SORTS, listItems, type ItemFilter, type ItemSort } from "./repo";

type InventoryFilter = ItemFilter & { q: string; sort: ItemSort; step?: NextStepCode };
type QueryInput = URLSearchParams | Record<string, string | string[] | undefined>;

export function parseInventoryFilter(query: QueryInput): InventoryFilter {
  const first = (key: string) => {
    if (query instanceof URLSearchParams) return query.get(key);
    const value = query[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const category = first("category");
  const status = first("status");
  const sort = first("sort");
  const step = first("step");
  return {
    q: first("q")?.trim() ?? "",
    category: CATEGORIES.find((value) => value === category),
    status: ITEM_STATUSES.find((value) => value === status),
    sort: ITEM_SORTS.find((value) => value === sort) ?? "updated",
    step: NEXT_STEP_CODES.find((value) => value === step),
  };
}

export function inventoryFilterParams({ q, category, status, sort, step }: InventoryFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (category) params.set("category", category);
  if (status) params.set("status", status);
  if (sort !== "updated") params.set("sort", sort);
  if (step) params.set("step", step);
  return params;
}

export function inventoryListContext(list: string | string[] | undefined) {
  const filter = parseInventoryFilter(new URLSearchParams(typeof list === "string" ? list : ""));
  return { filter, listQuery: inventoryFilterParams(filter).toString() };
}

/** 할 일별 요약은 할 일 조건을 적용하기 전 항목을 쓴다. 화면과 CSV에는 그 조건까지 적용한 순서를 쓴다. */
export function inventoryRows(db: Db, isDemo: boolean, filter: InventoryFilter) {
  const all = listItems(db, isDemo, filter).map((row) => ({
    ...row,
    step: nextStep({
      status: row.item.status,
      priceCount: row.priceCount,
      scenarioCount: row.scenarioCount,
      chosenMethod: row.item.chosenMethod,
      hasResult: row.resultCount > 0,
    }),
  }));
  return { all, rows: filter.step ? all.filter((row) => row.step === filter.step) : all };
}

/** 목록에서 열었으면 그 목록의 현재 순서를 따른다. 직접 연 물건은 등록 순서로 이동한다. */
export function inventoryNavigation(db: Db, isDemo: boolean, itemId: number, list: string | string[] | undefined) {
  const { filter, listQuery } = inventoryListContext(list);
  if (!listQuery) return { listQuery, ...adjacentItems(db, isDemo, itemId) };

  const { rows } = inventoryRows(db, isDemo, filter);
  const index = rows.findIndex(({ item }) => item.id === itemId);
  return {
    listQuery,
    prev: rows[index - 1]?.item ?? null,
    next: index >= 0 ? rows[index + 1]?.item ?? null : null,
  };
}
