// 자료 점검: 아직 팔지 않은 물건의 가격 자료·계산 중 "다시 확인할 것"을 모은다.
// 금액을 평가하거나 예측하지 않는다. 날짜와 저장된 사실만 본다.

import { breakEvenDirectSale } from "./break-even";
import { classifyRecord, daysBetween, isQuoteExpired, type ComparableItem, type ComparableRecord } from "./compare";
import { computeNet, type CostInputs } from "./net";
import { sortPosted, type PostedPoint } from "./posted-price";
import { channelKey } from "./review";
import { basisIssues, primaryScenario, type BasisIssue } from "./scenario";
import type { Currency, PriceType, SaleMethod } from "./types";

export type CheckupPrice = ComparableRecord & { sourceName: string };
type OldPrice = Pick<CheckupPrice, "id" | "priceType" | "amountMinor" | "currency" | "sourceName" | "checkedDate">;

export type CheckupScenario = {
  method: SaleMethod;
  channel?: string;
  saleAmount: number;
  basisPriceRecordId: number | null;
  basisPriceType: PriceType | null;
  /** 아래는 손익분기 계산용. 없으면 "올린 가격이 손익분기보다 낮음" 점검을 하지 않는다. */
  isPrimary?: boolean;
} & Partial<Omit<CostInputs, "saleAmount">>;

export type CheckupFinding =
  /** 유효기간이 지난 매입 견적 */
  | { kind: "QUOTE_EXPIRED"; priceId: number; sourceName: string; amountMinor: number; currency: Currency; validUntil: string; daysAgo: number }
  /** 유효기간이 남은 매입 견적(며칠 남았는지만 알려 준다. "임박" 기준은 두지 않는다) */
  | { kind: "QUOTE_VALID"; priceId: number; sourceName: string; amountMinor: number; currency: Currency; validUntil: string; daysLeft: number }
  /** 비교에 포함된 자료 중 확인한 지 오래된 것 */
  | { kind: "OLD_DATA"; records: OldPrice[] }
  /** 저장한 계산의 기준 자료에 문제가 있음 */
  | { kind: "BASIS_ISSUE"; method: SaleMethod; channel: string; issues: BasisIssue[] }
  /** 답하지 않은 제안이 있음(며칠 지났는지만 알려 준다. "빨리 답하라"는 기준은 두지 않는다) */
  | { kind: "OPEN_OFFERS"; count: number; oldestReceivedDate: string; oldestDays: number }
  /** 판매처별 마지막으로 기록한 가격이 손익분기 개인 판매금액보다 낮음(내가 입력한 비용으로 한 산수) */
  | { kind: "POSTED_BELOW_BREAK_EVEN"; posted: number; breakEven: number; channel: string; postedDate: string; postedId: number };

export type CheckupOffer = { status: string; receivedDate: string };

export type CheckupInput = {
  item: ComparableItem;
  prices: CheckupPrice[];
  scenarios: CheckupScenario[];
  offers?: CheckupOffer[];
  posted?: PostedPoint[];
};

function costsOf(sc: CheckupScenario): CostInputs | null {
  const { feeMode, feeAmount, feeRateBp, shipping, packing, transport } = sc;
  if (feeMode === undefined || feeAmount === undefined || feeRateBp === undefined || shipping === undefined || packing === undefined || transport === undefined) {
    return null;
  }
  return { saleAmount: sc.saleAmount, feeMode, feeAmount, feeRateBp, shipping, packing, transport };
}

/**
 * 물건 화면과 같은 규칙의 손익분기 개인 판매금액: 개인 판매·업체 기준 계산이 있고,
 * 업체 계산의 기준 자료에 문제가 없고, 개인 판매 비용을 모두 알 때만. 아니면 null.
 */
export function breakEvenFor(scenarios: CheckupScenario[], prices: CheckupPrice[], today: string, postedChannel = ""): number | null {
  const pickable = scenarios.map((s) => ({ ...s, isPrimary: s.isPrimary ?? false }));
  const channel = channelKey(postedChannel);
  const matches = channel ? pickable.filter((s) => s.method === "DIRECT" && channelKey(s.channel ?? "") === channel) : [];
  const exact = matches.find((s) => s.channel === postedChannel.trim());
  const direct = exact ?? primaryScenario(matches.length ? matches : pickable, "DIRECT");
  const buyback = primaryScenario(pickable, "BUYBACK");
  if (!direct || !buyback) return null;
  // 해당 판매처 계산이 없을 때는 판매처 이름 없는 기준 계산만 공통 비용으로 쓴다.
  if (channel && !matches.length && channelKey(direct.channel ?? "")) return null;
  const directCosts = costsOf(direct);
  const buybackCosts = costsOf(buyback);
  if (!directCosts || !buybackCosts) return null;
  const basis = buyback.basisPriceRecordId !== null ? prices.find((p) => p.id === buyback.basisPriceRecordId) : undefined;
  if (basisIssues(buyback, basis, today).length > 0) return null;
  const even = breakEvenDirectSale(directCosts, computeNet(buybackCosts).net);
  return even.ok ? even.saleAmount : null;
}

export function checkupItem(input: CheckupInput, today: string): CheckupFinding[] {
  const out: CheckupFinding[] = [];
  const quotes = input.prices
    .filter((p) => p.priceType === "BUYBACK_QUOTE" && p.quoteValidUntil !== null)
    .sort((a, b) => a.quoteValidUntil!.localeCompare(b.quoteValidUntil!) || a.id - b.id);
  for (const p of quotes) {
    const base = { priceId: p.id, sourceName: p.sourceName, amountMinor: p.amountMinor, currency: p.currency, validUntil: p.quoteValidUntil! };
    if (isQuoteExpired(p, today)) out.push({ kind: "QUOTE_EXPIRED", ...base, daysAgo: daysBetween(p.quoteValidUntil!, today) });
    else out.push({ kind: "QUOTE_VALID", ...base, daysLeft: daysBetween(today, p.quoteValidUntil!) });
  }
  // 전체 기간의 가격 비교에 포함되는 자료만 점검한다.
  const old = input.prices
    .filter((price) => {
      const { eligible, warnings } = classifyRecord(input.item, price, today, null);
      return eligible && warnings.includes("OLD_DATA");
    })
    .sort((a, b) => a.checkedDate.localeCompare(b.checkedDate) || a.id - b.id)
    .map(({ id, priceType, amountMinor, currency, sourceName, checkedDate }) => ({ id, priceType, amountMinor, currency, sourceName, checkedDate }));
  if (old.length > 0) out.push({ kind: "OLD_DATA", records: old });
  for (const sc of input.scenarios) {
    const basis = sc.basisPriceRecordId !== null ? input.prices.find((p) => p.id === sc.basisPriceRecordId) : undefined;
    const issues = basisIssues(sc, basis, today);
    if (issues.length > 0) out.push({ kind: "BASIS_ISSUE", method: sc.method, channel: sc.channel ?? "", issues });
  }
  // 판매처별 마지막 기록을 해당 판매처 비용으로 점검한다. 날짜가 같으면 나중에 입력한 기록을 쓴다.
  const latestByChannel = new Map<string, PostedPoint>();
  for (const posted of sortPosted(input.posted ?? [])) latestByChannel.set(channelKey(posted.channel ?? ""), posted);
  for (const latest of latestByChannel.values()) {
    const even = breakEvenFor(input.scenarios, input.prices, today, latest.channel);
    if (even !== null && latest.amount < even) {
      out.push({ kind: "POSTED_BELOW_BREAK_EVEN", posted: latest.amount, breakEven: even, channel: latest.channel ?? "", postedDate: latest.postedDate, postedId: latest.id });
    }
  }
  const open = (input.offers ?? []).filter((o) => o.status === "OPEN");
  if (open.length > 0) {
    const oldest = open.reduce((a, b) => (a.receivedDate <= b.receivedDate ? a : b));
    out.push({ kind: "OPEN_OFFERS", count: open.length, oldestReceivedDate: oldest.receivedDate, oldestDays: daysBetween(oldest.receivedDate, today) });
  }
  return out;
}

/** 손볼 것이 있는지. 유효기간이 남은 견적은 참고 정보라 세지 않는다. */
export function needsAttention(findings: CheckupFinding[]): boolean {
  return findings.some((f) => f.kind !== "QUOTE_VALID");
}

export function countFindings(all: CheckupFinding[][]): Record<CheckupFinding["kind"], number> {
  const c = { QUOTE_EXPIRED: 0, QUOTE_VALID: 0, OLD_DATA: 0, BASIS_ISSUE: 0, OPEN_OFFERS: 0, POSTED_BELOW_BREAK_EVEN: 0 };
  for (const list of all) {
    for (const f of list) {
      if (f.kind === "OLD_DATA") c.OLD_DATA += f.records.length;
      else if (f.kind === "OPEN_OFFERS") c.OPEN_OFFERS += f.count;
      else c[f.kind]++;
    }
  }
  return c;
}
