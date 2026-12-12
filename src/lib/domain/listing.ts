// 판매글 초안(템플릿 방식). 사용자가 입력한 사실만 문장으로 옮기고, 입력하지 않은 내용은 만들어내지 않는다.

import { formatMoney } from "./money";
import { basisIssues, listingScenario, type BasisIssue, type BasisRecord, type ChosenSnapshot, type ScenarioBasis } from "./scenario";
import { CATEGORY_LABEL, CONDITION_LABEL, type Category, type Condition, type SaleMethod, type TriState } from "./types";

export type ListingItem = {
  category: Category;
  name: string;
  identifier: string | null;
  condition: Condition;
  defects: string | null;
  components: string | null;
  author: string | null;
  publisher: string | null;
  edition: string | null;
  hasWriting: TriState;
  hasUnderline: TriState;
  hasDamage: TriState;
  hasSupplement: TriState;
};

export type ListingDraft = {
  title: string;
  /** 항목마다 한 줄씩 쓴 본문 */
  body: string;
  /** 같은 사실을 한 줄로 이은 짧은 본문(채팅·짧은 글용). 내용은 body와 같고 형식만 다르다. */
  compact: string;
  missing: string[];
};

export type ListingDraftCopy = "title" | "full" | "compact";
/** 숫자는 내 템플릿 번호다. 그 밖에는 기본 초안에서 고른 형식이다. */
export type ListingCopyTarget = ListingDraftCopy | number;

export function listingCopyText(draft: ListingDraft, target: ListingDraftCopy): string {
  return target === "full" ? `${draft.title}\n\n${draft.body}` : draft[target];
}

export type ListingPrice =
  | { kind: "valid"; amount: number; changedSinceChoice: boolean }
  | { kind: "missing"; amount: null }
  | { kind: "stale"; amount: null; issues: (BasisIssue | "CHOSEN_SCENARIO_MISSING")[] };

type ListingScenario = ScenarioBasis & { method: SaleMethod; isPrimary: boolean; channel: string };

/** 판매글은 선택 또는 기준 계산의 현재 금액을 쓴다. 문제가 생기면 그 금액을 빼고 다른 계산으로 바꾸지 않는다. */
export function resolveListingPrice(
  item: Pick<ChosenSnapshot, "chosenMethod" | "chosenChannel" | "chosenSaleAmount">,
  scenarios: ListingScenario[],
  liveBasisForItem: (id: number) => BasisRecord | undefined,
  today: string,
): ListingPrice {
  const scenario = listingScenario(item, scenarios);
  if (!scenario) {
    return item.chosenMethod === "DIRECT"
      ? { kind: "stale", amount: null, issues: ["CHOSEN_SCENARIO_MISSING"] }
      : { kind: "missing", amount: null };
  }
  const basis = scenario.basisPriceRecordId === null ? undefined : liveBasisForItem(scenario.basisPriceRecordId);
  const issues = basisIssues(scenario, basis, today);
  if (issues.length > 0) return { kind: "stale", amount: null, issues };
  const changedSinceChoice = item.chosenMethod === "DIRECT" && scenario.channel === (item.chosenChannel ?? "")
    && item.chosenSaleAmount !== null && scenario.saleAmount !== item.chosenSaleAmount;
  return { kind: "valid", amount: scenario.saleAmount, changedSinceChoice };
}

/** 글자 수(공백·줄바꿈 포함, 유니코드 문자 단위). 판매처의 글자 수 제한은 앱이 알지 못하므로 숫자만 보여 준다. */
export function charCount(text: string): number {
  return Array.from(text).length;
}

function tri(label: string, v: TriState): string | null {
  if (v === "YES") return `${label}: 있음`;
  if (v === "NO") return `${label}: 없음`;
  return null; // 모름 → 쓰지 않는다
}

export function buildListingDraft(item: ListingItem, askingPrice: number | null): ListingDraft {
  const missing: string[] = [];
  const lines: string[] = [];
  let title: string;

  if (item.category === "BOOK") {
    title = [item.name, item.edition, item.author ? `(${item.author})` : null].filter(Boolean).join(" ");
    lines.push(`제목: ${item.name}`);
    if (item.author) lines.push(`저자: ${item.author}`);
    if (item.publisher) lines.push(`출판사: ${item.publisher}`);
    if (item.edition) lines.push(`판본: ${item.edition}`);
    else missing.push("판본(몇 판·몇 쇄인지)");
    if (item.identifier) lines.push(`ISBN: ${item.identifier}`);
    lines.push(`상태: ${CONDITION_LABEL[item.condition]}`);
    const facts: [string, TriState, string][] = [
      ["필기", item.hasWriting, "필기 유무"],
      ["밑줄", item.hasUnderline, "밑줄 유무"],
      ["파손", item.hasDamage, "파손 유무"],
      ["부록", item.hasSupplement, "부록 유무"],
    ];
    for (const [label, v, missLabel] of facts) {
      const t = tri(label, v);
      if (t) lines.push(t);
      else missing.push(missLabel);
    }
  } else {
    title = [item.name, item.identifier].filter(Boolean).join(" ");
    lines.push(`품목: ${CATEGORY_LABEL[item.category]}`);
    lines.push(`제품명: ${item.name}`);
    if (item.identifier) lines.push(`모델명: ${item.identifier}`);
    else missing.push("모델명");
    lines.push(`상태: ${CONDITION_LABEL[item.condition]}`);
    if (item.components) lines.push(`구성품: ${item.components}`);
    else missing.push("구성품");
  }

  if (item.defects) lines.push(`하자: ${item.defects}`);
  else missing.push("하자 유무(없다면 '없음'이라고 직접 입력)");
  if (item.category === "BOOK" && item.components) lines.push(`구성품: ${item.components}`);

  if (askingPrice !== null) lines.push(`희망 가격: ${formatMoney(askingPrice)}`);

  return { title: title.trim(), body: lines.join("\n"), compact: lines.join(" / ").replace(/\s*[\r\n\u2028\u2029]+\s*/gu, " / "), missing };
}
