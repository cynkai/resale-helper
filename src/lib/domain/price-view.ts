import { PRICE_SORTS, sortForDisplay, type ComparableRecord, type PriceSort, type TypeGroup } from "./compare";

export const PRICE_WINDOWS = [
  { value: "30", label: "최근 30일" },
  { value: "90", label: "최근 90일" },
  { value: "180", label: "최근 180일" },
  { value: "365", label: "최근 1년" },
  { value: "all", label: "전체 기간" },
] as const;

type QueryValue = string | string[] | undefined;

export function readPriceView({ days, sort, hide }: { days?: QueryValue; sort?: QueryValue; hide?: QueryValue }) {
  const window = PRICE_WINDOWS.find(option => option.value === days);
  const order = PRICE_SORTS.find(option => option === sort);
  const windowParam = window?.value ?? "180";
  return {
    windowParam,
    windowDays: windowParam === "all" ? null : Number(windowParam),
    priceSort: order ?? "default",
    hideExcluded: hide === "excluded",
    invalid: (days !== undefined && !window) || (sort !== undefined && !order) || (hide !== undefined && hide !== "excluded"),
  };
}

export type PriceView = { windowParam: string; priceSort: PriceSort; hideExcluded: boolean };

export function priceViewParams({ windowParam, priceSort, hideExcluded }: PriceView) {
  const params = new URLSearchParams();
  if (windowParam !== "180") params.set("days", windowParam);
  if (priceSort !== "default") params.set("sort", priceSort);
  if (hideExcluded) params.set("hide", "excluded");
  return params;
}

/** 가격 자료 폼과 상세 화면을 오갈 때 같은 보기 조건을 유지한다. */
export function withPriceView(path: string, view: PriceView): string {
  const query = priceViewParams(view);
  return query.size ? `${path}${path.includes("?") ? "&" : "?"}${query}` : path;
}

export function visiblePriceRows<R extends ComparableRecord>(group: TypeGroup<R>, sort: PriceSort, hideExcluded: boolean) {
  const included = sortForDisplay(group.eligible, sort);
  return hideExcluded ? included : included.concat(sortForDisplay(group.excluded, sort));
}
