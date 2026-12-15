// 사람이 읽을 수 있는 전체 내보내기(JSON). 현재 모드의 물건·가격 자료·비용 계산·판매 결과를 물건 단위로 묶는다.
// - 가격 유형은 그대로 싣고 서로 합치지 않는다. 물건을 가로지르는 총액도 만들지 않는다.
// - "모름"은 null로 싣는다(0으로 바꾸지 않는다).
// - 설정(가져오기 토큰 해시 등)은 싣지 않는다.

import type { CostScenario, Item, ItemPhoto, Offer, PostedPrice, PriceHistoryRow, PriceRecord, SaleResult } from "../db/schema";
import type { ValidCostPreset } from "./cost-preset";
import { convertToKrw, fxRateToPlain } from "./fx";
import { computeNet } from "./net";
import { reviewRow } from "./review";
import { chosenScenario } from "./scenario";

export const FULL_EXPORT_VERSION = 1;

function exportKrwReference(p: PriceRecord) {
  if (p.currency === "KRW" || p.fxRateE4 === null || p.fxDate === null) return null;
  const amount = convertToKrw(p.amountMinor, p.currency, p.fxRateE4);
  return {
    amount: amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : amount.toString(),
    rate: fxRateToPlain(p.fxRateE4),
    rateDate: p.fxDate,
  };
}

export type FullExportSource = {
  item: Item;
  prices: PriceRecord[];
  /** 가격 자료 id → 이전 값(오래된 것부터). 없으면 빈 목록으로 본다. */
  history?: Map<number, PriceHistoryRow[]>;
  scenarios: CostScenario[];
  saleResult: SaleResult | undefined;
  /** 받은 제안(받은 날짜순). 없으면 빈 목록으로 본다. */
  offers?: Offer[];
  /** 내 판매글에 올린 가격 기록(날짜순). 없으면 빈 목록으로 본다. */
  postedPrices?: PostedPrice[];
  /** 물건 사진(맨 앞이 대표 사진). 사진 자체는 싣지 않고 크기와 순서만 싣는다. 없으면 빈 목록으로 본다. */
  photos?: Pick<ItemPhoto, "width" | "height" | "byteSize" | "createdAt">[];
};

export function buildFullExport(input: {
  demo: boolean;
  exportedDate: string;
  sources: FullExportSource[];
  /** 내가 만든 판매글 템플릿(현재 모드). */
  templates?: { name: string; body: string }[];
  /** 내 비용 묶음(현재 모드). 사용자가 저장한 값이며 null은 모름. */
  costPresets?: ValidCostPreset[];
}) {
  return {
    format: "resale-helper-export",
    version: FULL_EXPORT_VERSION,
    exportedDate: input.exportedDate,
    mode: input.demo ? "DEMO" : "REAL",
    notes: [
      "금액은 원(KRW) 정수입니다. null은 '모름'이며 0원과 다릅니다.",
      "외화 가격 자료의 amount는 그 통화의 최소단위 정수이고, krwReference는 사용자가 입력한 환율과 기준일로 환산한 참고값입니다(비교·요약에 쓰지 않음).",
      "krwReference.amount는 안전한 정수 범위(9007199254740991)까지 숫자이고, 이를 넘으면 원 단위의 정확한 십진 문자열입니다.",
      "가격 유형(priceType)이 다른 자료는 서로 비교하거나 합치지 않습니다.",
      "scenarios의 channel은 사용자가 적은 판매처 이름이고(''은 이름 없음), isPrimary는 같은 방식의 계산이 여러 개일 때 사용자가 기준으로 표시한 것입니다.",
      "chosen의 scenarioId는 선택한 계산의 id입니다. 연결된 계산이 없으면 null이며 선택 당시 기록은 남습니다.",
      "previousValues는 같은 매물을 고치기 전의 값이며 별도 표본이 아닙니다.",
      "판매 결과는 사용자가 기록한 값이며 외부에서 검증된 체결가가 아닙니다.",
      "photos에는 사진의 크기와 순서만 담고 사진 파일은 담지 않습니다. 사진은 DB 백업 파일에 들어 있습니다.",
      ...(input.demo ? ["데모 모드의 가상 자료입니다. 실제 시세가 아닙니다."] : []),
    ],
    listingTemplates: (input.templates ?? []).map((t) => ({ name: t.name, body: t.body })),
    costPresets: (input.costPresets ?? []).map((p) => ({
      name: p.name,
      feeMode: p.feeMode,
      feeAmount: p.feeAmount,
      feeRateBp: p.feeRateBp,
      shipping: p.shipping,
      packing: p.packing,
      transport: p.transport,
      expectedMinutes: p.expectedMinutes,
    })),
    itemCount: input.sources.length,
    items: input.sources.map(({ item, prices, history, scenarios, saleResult, offers, postedPrices, photos }) => {
      return {
        id: item.id,
        category: item.category,
        // 내가 산 가격·산 날짜(사용자가 적은 값, 없으면 null). 가격 자료가 아니다.
        purchase: { amount: item.purchaseAmount, date: item.purchaseDate },
        status: item.status,
        name: item.name,
        identifier: item.identifier,
        condition: item.condition,
        defects: item.defects,
        components: item.components,
        memo: item.memo,
        book:
          item.category === "BOOK"
            ? {
                author: item.author,
                publisher: item.publisher,
                edition: item.edition,
                hasWriting: item.hasWriting,
                hasUnderline: item.hasUnderline,
                hasDamage: item.hasDamage,
                hasSupplement: item.hasSupplement,
              }
            : null,
        createdAt: item.createdAt,
        prices: prices.map((p) => ({
          id: p.id,
          priceType: p.priceType,
          amount: p.amountMinor,
          currency: p.currency,
          // 외화 자료의 환산 참고(사용자가 입력한 환율 기준). 원화 자료와 섞어 쓰지 않는다.
          krwReference: exportKrwReference(p),
          sourceName: p.sourceName,
          sourceUrl: p.sourceUrl,
          externalId: p.externalId,
          checkedDate: p.checkedDate,
          tradeDate: p.tradeDate,
          productIdentifier: p.productIdentifier,
          condition: p.condition,
          components: p.components,
          componentsMatch: p.componentsMatch,
          bundleType: p.bundleType,
          shippingIncluded: p.shippingIncluded,
          verificationMethod: p.verificationMethod,
          quoteValidUntil: p.quoteValidUntil,
          deductionTerms: p.deductionTerms,
          inputRoute: p.inputRoute,
          includedInComparison: p.includedInComparison,
          memo: p.memo,
          // 같은 매물을 고치기 전의 값. 표본으로 세지 않는다.
          previousValues: (history?.get(p.id) ?? []).map((h) => ({
            priceType: h.priceType,
            sourceName: h.sourceName,
            amount: h.amountMinor,
            currency: h.currency,
            checkedDate: h.checkedDate,
          })),
        })),
        scenarios: scenarios.map((s) => {
          const net = computeNet(s);
          return {
            id: s.id,
            method: s.method,
            channel: s.channel,
            isPrimary: s.isPrimary,
            saleAmount: s.saleAmount,
            basisPriceRecordId: s.basisPriceRecordId,
            basisPriceType: s.basisPriceType,
            feeMode: s.feeMode,
            feeAmount: s.feeAmount,
            feeRateBp: s.feeRateBp,
            shipping: s.shipping,
            packing: s.packing,
            transport: s.transport,
            expectedMinutes: s.expectedMinutes,
            memo: s.memo,
            computed: { fee: net.fee, complete: net.complete, missing: net.missing, net: net.net },
          };
        }),
        chosen:
          item.chosenMethod === null
            ? null
            : {
                scenarioId: chosenScenario(item, scenarios)?.id ?? null,
                method: item.chosenMethod,
                channel: item.chosenEstimate?.channel ?? item.chosenChannel ?? "",
                saleAmount: item.chosenSaleAmount,
                netAmount: item.chosenNetAmount,
                chosenAt: item.chosenAt,
                estimate: item.chosenEstimate,
              },
        // 받은 제안은 사용자가 적은 기록이며 가격 자료가 아니다.
        offers: (offers ?? []).map((o) => ({ receivedDate: o.receivedDate, amount: o.amount, channel: o.channel, status: o.status, memo: o.memo })),
        // 내 판매글에 올린 가격 기록. 사용자가 적은 값이며 가격 자료가 아니다.
        postedPrices: (postedPrices ?? []).map((p) => ({ postedDate: p.postedDate, amount: p.amount, channel: p.channel, memo: p.memo })),
        // 사진은 크기와 순서만(맨 앞이 대표 사진). 위치 정보 같은 메타데이터는 저장할 때 이미 지웠다.
        photos: (photos ?? []).map((ph) => ({ width: ph.width, height: ph.height, bytes: ph.byteSize, addedAt: ph.createdAt })),
        saleResult: saleResult
          ? {
              channel: saleResult.channel,
              soldDate: saleResult.soldDate,
              amount: saleResult.amount,
              costTotal: saleResult.costTotal,
              // 항목별 실제 비용(적은 경우만 값이 있다. null = 적지 않음/모름).
              costItems: {
                fee: saleResult.feeActual,
                shipping: saleResult.shippingActual,
                packing: saleResult.packingActual,
                transport: saleResult.transportActual,
              },
              minutesSpent: saleResult.minutesSpent,
              memo: saleResult.memo,
              review: reviewRow({
                chosenSaleAmount: item.chosenSaleAmount,
                chosenNetAmount: item.chosenNetAmount,
                expectedMinutes: item.chosenEstimate?.expectedMinutes ?? null,
                amount: saleResult.amount,
                costTotal: saleResult.costTotal,
                minutesSpent: saleResult.minutesSpent,
              }),
            }
          : null,
      };
    }),
  };
}

export type FullExport = ReturnType<typeof buildFullExport>;
