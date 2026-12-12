// 물건마다 "다음에 할 일" 한 가지를 고른다. 이미 입력된 것만 보고 정하며, 판매를 권하거나 금액을 판단하지 않는다.

import type { ItemStatus, SaleMethod } from "./types";

export type NextStepInput = {
  status: ItemStatus;
  priceCount: number;
  scenarioCount: number;
  chosenMethod: SaleMethod | null;
  hasResult: boolean;
};

export type NextStepCode = "ADD_PRICES" | "ENTER_COSTS" | "CHOOSE_METHOD" | "POST_LISTING" | "RECORD_RESULT" | "DONE";

export const NEXT_STEP_CODES = ["ADD_PRICES", "ENTER_COSTS", "CHOOSE_METHOD", "POST_LISTING", "RECORD_RESULT", "DONE"] as const satisfies readonly NextStepCode[];

export const NEXT_STEP_LABEL: Record<NextStepCode, string> = {
  ADD_PRICES: "가격 자료 넣기",
  ENTER_COSTS: "판매 금액·비용 입력하기",
  CHOOSE_METHOD: "판매 방법 정하기",
  POST_LISTING: "판매글 복사해 올리기",
  RECORD_RESULT: "팔리면 판매 결과 기록하기",
  DONE: "판매 결과까지 기록함",
};

const NEXT_STEP_TARGET: Record<NextStepCode, string> = {
  ADD_PRICES: "/prices/new",
  ENTER_COSTS: "#net",
  CHOOSE_METHOD: "#choose",
  POST_LISTING: "#listing",
  RECORD_RESULT: "#result",
  DONE: "#result",
};

/** 앱 내부 경로에 목록에서 넘어온 조건을 한 개의 매개변수로 넣는다. */
export function withInventoryList(path: string, listQuery: string): string {
  if (!listQuery) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams({ list: listQuery })}`;
}

export function itemDetailHref(itemId: number, listQuery = ""): string {
  return withInventoryList(`/items/${itemId}`, listQuery);
}

export function priceEditHref(itemId: number, priceId: number, listQuery = ""): string {
  return withInventoryList(`/items/${itemId}/prices/${priceId}/edit`, listQuery);
}

export function nextStepHref(itemId: number, step: NextStepCode, listQuery = ""): string {
  const target = NEXT_STEP_TARGET[step];
  if (target.startsWith("#")) return itemDetailHref(itemId, listQuery) + target;
  return withInventoryList(`/items/${itemId}${target}`, listQuery);
}

export function nextStep(s: NextStepInput): NextStepCode {
  if (s.hasResult) return "DONE";
  // 판매 완료로 표시했는데 결과 기록이 없으면 기록이 먼저다.
  if (s.status === "SOLD") return "RECORD_RESULT";
  // 가격 자료 없이 금액을 직접 입력한 계산도 다음 단계로 이어진다.
  if (s.priceCount === 0 && s.scenarioCount === 0) return "ADD_PRICES";
  if (s.scenarioCount === 0) return "ENTER_COSTS";
  if (s.chosenMethod === null) return "CHOOSE_METHOD";
  // 업체에 넘기기로 했으면 판매글이 필요 없다.
  if (s.status === "OWNED" && s.chosenMethod === "DIRECT") return "POST_LISTING";
  return "RECORD_RESULT";
}

/** 할 일별 건수(목록 화면의 요약). 금액은 다루지 않는다. */
export function countNextSteps(steps: NextStepCode[]): Record<NextStepCode, number> {
  const c: Record<NextStepCode, number> = { ADD_PRICES: 0, ENTER_COSTS: 0, CHOOSE_METHOD: 0, POST_LISTING: 0, RECORD_RESULT: 0, DONE: 0 };
  for (const s of steps) c[s]++;
  return c;
}
