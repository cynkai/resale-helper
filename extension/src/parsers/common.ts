// 사이트 공통 도우미. 페이지가 스스로 공개한 구조화 정보(schema.org JSON-LD의 Product)만 읽는다.
// 화면 글자를 훑어 가격을 짐작하지 않는다(추천 매물의 가격을 잘못 집을 수 있다).

import type { ClipResult, ListingStatus } from "./types";

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isSchemaType(value: unknown, name: "Product" | "Offer"): boolean {
  return value === name || value === `https://schema.org/${name}` || value === `http://schema.org/${name}`;
}

/** 문서의 JSON-LD에서 Product 노드를 찾는다(최상위, 배열, @graph 안). 해석할 수 없는 스크립트는 건너뛴다. */
export function findProducts(doc: Document): Json[] {
  const out: Json[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isObj(v)) {
      const type = v["@type"];
      const types = Array.isArray(type) ? type : [type];
      if (types.some((t) => isSchemaType(t, "Product"))) out.push(v);
      if (Array.isArray(v["@graph"])) v["@graph"].forEach(visit);
    }
  };
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      visit(JSON.parse(s.textContent ?? ""));
    } catch {
      // 깨진 JSON-LD는 무시한다.
    }
  }
  return out;
}

function singleOffer(product: Json): Json | null {
  const offers = product["offers"];
  if (Array.isArray(offers) && offers.length !== 1) return null;
  const offer = Array.isArray(offers) ? offers[0] : offers;
  if (!isObj(offer) || "offerCount" in offer || "lowPrice" in offer || "highPrice" in offer || "offers" in offer) return null;
  const type = offer["@type"];
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    if (!types.length || !types.every((t) => isSchemaType(t, "Offer"))) return null;
  }
  return offer;
}

/** 330000, "330000", "470000.0" → 정수 원. 그 밖(음수, 소수점 이하 값, 문자 섞임)은 null. */
export function wonFromOfferPrice(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  const m = /^(\d{1,12})(?:\.0+)?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/** schema.org availability → 판매 상태. 판매 중/판매 완료로 분명히 읽히는 값만 받는다. */
export function statusFromAvailability(v: unknown): ListingStatus | null {
  if (typeof v !== "string") return null;
  const key = v.replace(/^https?:\/\/schema\.org\//i, "").toLowerCase();
  if (key === "instock") return "ON_SALE";
  if (key === "soldout") return "SOLD";
  return null;
}

/** 저장할 URL: 프로토콜·호스트·경로만 남긴다(추적 파라미터와 해시 제거). */
export function cleanUrl(url: URL): string {
  return `${url.protocol}//${url.host}${url.pathname}`;
}

const TRACKING_KEYS = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "msclkid"]);

export const QUERY_IDENTITY_NOTE =
  "주소의 쿼리를 지우면 다른 매물과 구분할 수 없어 주소와 상품 정보를 비웠습니다. 쿼리 값은 자동으로 가져오지 않습니다. 매물을 확인하고 필요한 값과 안전한 매물별 주소를 직접 입력해 주세요.";

export const FRAGMENT_IDENTITY_NOTE =
  "주소의 해시 경로를 지우면 다른 매물과 구분할 수 없어 주소와 상품 정보를 비웠습니다. 매물을 확인하고 필요한 값과 안전한 매물별 주소를 직접 입력해 주세요.";

/** 쿼리나 해시 경로를 지우면 매물 식별자를 잃을 수 있는 이유. 일반 추적값·문서 앵커는 허용한다. */
export function identityLossReason(url: URL): string | null {
  if (Array.from(url.searchParams.keys()).some((key) => !TRACKING_KEYS.has(key))) return QUERY_IDENTITY_NOTE;
  if (/^#!?\//.test(url.hash)) return FRAGMENT_IDENTITY_NOTE;
  return null;
}

/** JSON-LD Product 하나에서 제목·가격·상태를 읽는다. seller 등 다른 항목은 건드리지 않는다. */
export function readProduct(doc: Document, base: Pick<ClipResult, "sourceName" | "url" | "externalId">): ClipResult {
  const result: ClipResult = { ...base, title: null, price: null, status: null, problems: [] };
  const products = findProducts(doc);
  if (products.length !== 1) {
    result.problems.push(
      products.length === 0
        ? "이 페이지에서 상품 정보를 찾지 못했습니다. 가격과 판매 상태를 직접 입력해 주세요."
        : "상품 정보가 여러 개라 어느 것이 이 매물인지 알 수 없습니다. 가격과 판매 상태를 직접 입력해 주세요.",
    );
    return result;
  }
  const product = products[0]!;
  const offer = singleOffer(product);
  // 다른 매물의 구조화 정보가 한 개만 있어도 현재 매물의 값으로 쓰지 않는다.
  for (const address of [product["url"], offer?.["url"]]) {
    if (address === undefined) continue;
    let matches = false;
    if (typeof address === "string" && address.trim()) {
      try {
        const linkedUrl = new URL(address, base.url);
        const identityProblem = base.externalId === null ? identityLossReason(linkedUrl) : null;
        if (identityProblem) {
          result.url = "";
          result.problems.push(identityProblem);
          return result;
        }
        matches = cleanUrl(linkedUrl).replace(/\/$/, "") === base.url.replace(/\/$/, "");
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
    if (!matches) {
      result.problems.push("상품 정보의 주소가 현재 매물과 일치하는지 확인할 수 없습니다. 가격과 판매 상태를 직접 입력해 주세요.");
      return result;
    }
  }
  const name = product["name"];
  if (typeof name === "string" && name.trim() !== "") result.title = name.trim().slice(0, 200);

  const currency = offer?.["priceCurrency"];
  if (!offer) result.problems.push("이 매물 한 건의 가격 정보를 확인하지 못했습니다. 직접 입력해 주세요.");
  else if (currency !== "KRW") result.problems.push("원화 가격이 아니거나 통화를 알 수 없습니다. 직접 입력해 주세요.");
  else {
    result.price = wonFromOfferPrice(offer["price"]);
    if (result.price === null) result.problems.push("가격을 읽지 못했습니다. 직접 입력해 주세요.");
  }
  result.status = offer ? statusFromAvailability(offer["availability"]) : null;
  if (result.status === null) result.problems.push("판매 상태를 읽지 못했습니다. 페이지를 보고 유형을 직접 골라 주세요.");
  return result;
}
