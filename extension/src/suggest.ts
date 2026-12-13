// 미리보기 초기값 만들기(순수 함수). 유형은 제안일 뿐이고 저장 전에 사용자가 확인하고 고른다.

import type { ExtractResult } from "./parsers";
import { cleanUrl, identityLossReason } from "./parsers/common";

export const CLIP_PRICE_TYPES = ["ASKING", "SOLD_LISTING"] as const;
export type ClipPriceType = (typeof CLIP_PRICE_TYPES)[number];

export type PreviewDraft = {
  /** 제안 유형. 판매 상태를 읽지 못했으면 ""(사용자가 반드시 골라야 저장된다). */
  priceType: ClipPriceType | "";
  amount: string;
  sourceName: string;
  sourceUrl: string;
  externalId: string;
  memo: string;
  /** 상태 등급은 추정하지 않는다. 항상 빈칸에서 시작한다. */
  condition: "";
  checkedDate: string;
  problems: string[];
};

/** 추적값·일반 앵커·끝 슬래시만 고쳤다면 같은 페이지에서 읽은 값은 여전히 유효하다. */
export function samePreviewSource(previous: string, current: string): boolean {
  if (previous === current) return true;
  try {
    const a = new URL(previous);
    const b = new URL(current);
    return [a, b].every(url => (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && !identityLossReason(url))
      && cleanUrl(a).replace(/\/$/, "") === cleanUrl(b).replace(/\/$/, "");
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return false;
  }
}

export function buildDraft(r: ExtractResult, today: string): PreviewDraft {
  if (!r.supported) {
    let sourceUrl = "";
    // 읽는 쪽에서 이미 주소를 비웠다면 그 이유를 그대로 알린다.
    let identityProblem = r.identityProblem ?? null;
    try {
      const url = new URL(r.url);
      if (url.protocol === "http:" || url.protocol === "https:") {
        identityProblem = identityLossReason(url);
        if (!identityProblem) sourceUrl = cleanUrl(url);
      }
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    return {
      priceType: "",
      amount: "",
      sourceName: "",
      // 브라우저 내부 페이지(chrome:// 등)의 주소는 원문 URL이 될 수 없으므로 넣지 않는다.
      sourceUrl,
      externalId: "",
      memo: "",
      condition: "",
      checkedDate: today,
      problems: [identityProblem ?? "이 페이지에서 매물 정보를 읽지 못했습니다(당근·번개장터·중고나라는 매물 한 건 페이지, 그 밖의 사이트는 상품 정보를 공개한 페이지만 읽습니다). 값을 직접 입력해 주세요."],
    };
  }
  const c = r.clip;
  return {
    priceType: c.status === "ON_SALE" ? "ASKING" : c.status === "SOLD" ? "SOLD_LISTING" : "",
    amount: c.price === null ? "" : String(c.price),
    sourceName: c.sourceName,
    sourceUrl: c.url,
    externalId: c.externalId ?? "",
    memo: c.title ?? "",
    condition: "",
    checkedDate: today,
    problems: c.problems,
  };
}

/** 가져오기 API에 보낼 레코드. 빈 값은 보내지 않는다. 판매자 정보 칸은 없다. */
export function toRecord(d: {
  priceType: string;
  amount: string;
  productIdentifier?: string;
  sourceName: string;
  sourceUrl: string;
  externalId: string;
  memo: string;
  condition: string;
  bundleType?: string;
  /** "" = 모름(보내지 않음), "YES", "NO". 추정하지 않고 사용자가 고른 값만 보낸다. */
  componentsMatch?: string;
  checkedDate: string;
}): Record<string, string> {
  const rec: Record<string, string> = {
    price_type: d.priceType,
    amount: d.amount.trim(),
    source_name: d.sourceName.trim(),
    checked_date: d.checkedDate,
  };
  if (d.sourceUrl.trim()) rec.source_url = d.sourceUrl.trim();
  if (d.externalId.trim()) rec.external_id = d.externalId.trim();
  const identifier = d.productIdentifier?.trim();
  if (identifier) rec.product_identifier = identifier;
  if (d.condition) rec.condition = d.condition;
  if (d.bundleType === "BUNDLE") rec.bundle_type = "BUNDLE";
  if (d.componentsMatch === "YES" || d.componentsMatch === "NO") rec.components_match = d.componentsMatch;
  if (d.memo.trim()) rec.memo = d.memo.trim();
  return rec;
}

/** 지난번에 저장한 물건(이 브라우저의 확장 저장소에만 둔다). 선택지로 보여 줄 뿐 자동으로 고르지 않는다. */
export type LastItem = { id: number; label: string; targetRevision?: string };

export function isTargetRevision(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

/** 저장소에서 꺼낸 값을 검사한다. 모양이 다르면 없는 것으로 본다. */
export function parseLastItem(v: unknown): LastItem | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "number" || !Number.isSafeInteger(o.id) || o.id <= 0) return null;
  if (typeof o.label !== "string") return null;
  if (o.targetRevision !== undefined && !isTargetRevision(o.targetRevision)) return null;
  const label = o.label.trim().slice(0, 200);
  return label ? { id: o.id, label, ...(o.targetRevision && { targetRevision: o.targetRevision }) } : null;
}
