// 물건 화면의 조회·계산.

import { breakEvenDirectSale } from "@/lib/domain/break-even";
import { buildPriceStrip } from "@/lib/domain/price-strip";
import { type BasisOption, type CopyOption } from "@/components/ScenarioForm";
import { countTrashedPrices, getSaleResult, listSameIdentifierItems, listChannelNames, listCostPresets, listOffers, listPastSalesForSameIdentifier, listPostedPrices, listPriceHistory, listPrices, listScenarios, listTemplates } from "@/lib/db/repo";
import { listPhotos } from "@/lib/db/photos";
import { presetFormValues } from "@/lib/domain/cost-preset";
import { positionAmong, postedDeltas, summarizePosted } from "@/lib/domain/posted-price";
import { buildTimeline } from "@/lib/domain/timeline";
import { COST_KEYS, costItemDiffs } from "@/lib/domain/review";
import { countOfferStatuses } from "@/lib/domain/offer";
import { buildComparison, PRICE_SORTS, type PriceSort } from "@/lib/domain/compare";
import { buildListingDraft, resolveListingPrice } from "@/lib/domain/listing";
import { formatMoney } from "@/lib/domain/money";
import { computeNet, netDifference, type NetResult } from "@/lib/domain/net";
import { basisIssues, basisOptionIssue, basisRevision, chosenScenario, isChoiceOutdated, needsPrimary, primaryScenario, scenarioLabel, type BasisIssue } from "@/lib/domain/scenario";
import { MIN_SAMPLES_FOR_SUMMARY, PRICE_TYPE_INFO, SALE_METHOD_LABEL, SALE_METHODS, type SaleMethod } from "@/lib/domain/types";
import type { Db } from "@/lib/db/client";
import type { Item } from "@/lib/db/schema";
import { scenarioInitial, WINDOWS } from "./_sections/shared";

/**
 * 물건 화면이 보여 줄 값을 한 번에 계산한다(조회와 순수 계산만, 화면 조각은 _sections에 있다).
 * 구역 컴포넌트는 여기서 만든 값만 받아 그린다.
 */
export function loadItemView(db: Db, demo: boolean, item: Item, sp: Record<string, string | string[] | undefined>, today: string, listQuery: string) {
  const windowParam = WINDOWS.find((w) => w.value === sp.days)?.value ?? "180";
  const windowDays = windowParam === "all" ? null : Number(windowParam);
  // 가격 자료 목록의 보기 순서와 제외 자료 숨김. 보기만 바꾸며 요약·비교에는 영향이 없다.
  const priceSort: PriceSort = PRICE_SORTS.includes(sp.sort as PriceSort) ? (sp.sort as PriceSort) : "default";
  const hideExcluded = sp.hide === "excluded";
  const pricesHref = (over: { days?: string; sort?: PriceSort; hide?: boolean }) => {
    const days = over.days ?? windowParam;
    const sort = over.sort ?? priceSort;
    const hide = over.hide ?? hideExcluded;
    const q = new URLSearchParams();
    if (listQuery) q.set("list", listQuery);
    if (days !== "180") q.set("days", days);
    if (sort !== "default") q.set("sort", sort);
    if (hide) q.set("hide", "excluded");
    const qs = q.toString();
    return `/items/${item.id}${qs ? `?${qs}` : ""}#prices`;
  };
  const prices = listPrices(db, item.id);
  const trashedPriceCount = countTrashedPrices(db, demo, item.id);
  const history = listPriceHistory(db, item.id);
  const comparison = buildComparison(item, prices, today, windowDays);
  const scenarios = listScenarios(db, item.id);
  const result = getSaleResult(db, item.id);

  // 방식마다 계산이 여러 개일 수 있다. 두 방법의 차이·손익분기는 방식별 "기준" 계산으로만 한다
  // (하나뿐이면 그것, 여러 개면 사용자가 표시한 것. 표시가 없으면 앱이 고르지 않는다).
  const byMethod = (m: SaleMethod) => primaryScenario(scenarios, m);
  const ofMethod = (m: SaleMethod) => scenarios.filter((s) => s.method === m);
  const netOf = new Map(scenarios.map((sc) => [sc.id, computeNet(sc)]));
  const issuesOf = new Map(
    scenarios.map((sc) => {
      const basis = sc.basisPriceRecordId !== null ? prices.find((p) => p.id === sc.basisPriceRecordId) : undefined;
      return [sc.id, basisIssues(sc, basis, today)];
    }),
  );
  const nets = Object.fromEntries(
    SALE_METHODS.map((m) => {
      const sc = byMethod(m);
      return [m, sc ? netOf.get(sc.id)! : null];
    }),
  ) as Record<SaleMethod, NetResult | null>;
  const issuesByMethod = Object.fromEntries(
    SALE_METHODS.map((m) => {
      const sc = byMethod(m);
      return [m, sc ? issuesOf.get(sc.id)! : []];
    }),
  ) as Record<SaleMethod, BasisIssue[]>;
  const undecidedPrimary = SALE_METHODS.filter((m) => needsPrimary(scenarios, m));
  const chosenSc = chosenScenario(item, scenarios);
  const channelNames = listChannelNames(db, demo);
  // 비용 베껴 오기: 내가 저장해 둔 비용 묶음(모든 계산 폼)과 이 물건의 다른 계산(새 계산 폼).
  // 묶음의 id는 계산 id와 겹치지 않게 음수로 준다.
  const presetOptions: CopyOption[] = listCostPresets(db, demo).map((p) => ({
    id: -p.id,
    label: `내 비용 묶음: ${p.name}`,
    values: presetFormValues(p),
  }));
  const copyOptions: CopyOption[] = [
    ...presetOptions,
    ...scenarios.map((sc) => ({
      id: sc.id,
      label: scenarioLabel(SALE_METHOD_LABEL[sc.method], sc.channel),
      values: scenarioInitial(sc),
    })),
  ];
  // 기준 자료에 문제가 있는 계산은 차액 비교에도 쓰지 않는다.
  const diff = netDifference(
    issuesByMethod.DIRECT.length === 0 ? nets.DIRECT : null,
    issuesByMethod.BUYBACK.length === 0 ? nets.BUYBACK : null,
  );
  // 손익분기: 업체 계산이 믿을 만하고(기준 자료 문제 없음) 개인 판매 비용을 모두 알 때만.
  const directSc = byMethod("DIRECT");
  const breakEven =
    directSc && byMethod("BUYBACK") && issuesByMethod.BUYBACK.length === 0 ? breakEvenDirectSale(directSc, nets.BUYBACK?.net ?? null) : null;
  const choiceOutdated = isChoiceOutdated(item, chosenSc);
  // 실제 비용을 항목별로 적으면 선택할 때 저장해 둔 어림값과 견준다.
  const resultActual = result
    ? { fee: result.feeActual, shipping: result.shippingActual, packing: result.packingActual, transport: result.transportActual }
    : null;
  const resultCostDiffs =
    resultActual && COST_KEYS.some((k) => resultActual[k] !== null)
      ? costItemDiffs(item.chosenEstimate?.costs ?? null, resultActual)
      : null;
  const templates = listTemplates(db, demo);
  const posted = listPostedPrices(db, item.id);
  const postedSummary = summarizePosted(posted);
  const postedDelta = postedDeltas(posted);
  // 가격 자료 분포 그림: 유형별 줄, 내 개인 판매 계산 금액·손익분기 금액·지금 올린 가격을 함께 표시(모두 내가 넣은 숫자에서 나온 값).
  const priceStrip = buildPriceStrip(comparison, {
    hideExcluded,
    saleAmount: directSc?.saleAmount ?? null,
    breakEven: breakEven?.ok ? breakEven.saleAmount : null,
    posted: postedSummary?.latest ?? null,
  });
  // 지금 올린 가격이 비교에 포함된 판매 중 희망가 사이에서 어디쯤인지(건수만). 요약처럼 3건 이상일 때만.
  const askingAmounts = comparison.groups.find((g) => g.priceType === "ASKING")?.eligible.map((c) => c.record.amountMinor) ?? [];
  const postedVsAsking =
    postedSummary && askingAmounts.length >= MIN_SAMPLES_FOR_SUMMARY ? positionAmong(postedSummary.latest, askingAmounts) : null;
  const offers = listOffers(db, item.id);
  const offerCounts = countOfferStatuses(offers.map((o) => o.status));
  // 제안을 받았을 때 비교할 업체 실수령액: 업체 기준 계산이 완전하고 기준 자료 문제가 없을 때만.
  const offerBuybackNet = byMethod("BUYBACK") && issuesByMethod.BUYBACK.length === 0 ? (nets.BUYBACK?.net ?? null) : null;
  const acceptedOffers = offers
    .filter((offer) => offer.status === "ACCEPTED")
    .map(({ id, amount, channel, receivedDate }) => ({ id, amount, channel, receivedDate }));
  const timeline = buildTimeline({ item, prices, history, posted, offers, result });

  const optionsFor = (method: SaleMethod): BasisOption[] => prices
    .filter((price) => basisOptionIssue(method, price, today) === null)
    .map((price) => ({
      id: price.id,
      label: `[${PRICE_TYPE_INFO[price.priceType].label}] ${price.sourceName} ${formatMoney(price.amountMinor)} (확인 ${price.checkedDate})`,
      amount: price.amountMinor,
      revision: basisRevision(price.priceType, price.amountMinor),
    }));
  const basisOptions: Record<SaleMethod, BasisOption[]> = {
    BUYBACK: optionsFor("BUYBACK"),
    DIRECT: optionsFor("DIRECT"),
  };

  const listingPrice = resolveListingPrice(item, scenarios, (id) => prices.find((p) => p.id === id && p.isDemo === demo), today);
  const draft = buildListingDraft(item, listingPrice.amount);

  // 같은 ISBN·모델명의 물건을 전에 판 내 기록(보여 주기만, 비교에는 넣지 않는다).
  const pastSales = listPastSalesForSameIdentifier(db, demo, item);
  // 같은 식별자로 등록한 다른 물건(아직 안 판 것). 두 번 등록했는지 알아차리게 한다.
  const siblings = listSameIdentifierItems(db, demo, item);
  const photos = listPhotos(db, item.id);

  return {
    item,
    photos,
    listQuery,
    pastSales,
    siblings,
    demo,
    today,
    windowParam,
    windowDays,
    priceSort,
    hideExcluded,
    pricesHref,
    prices,
    trashedPriceCount,
    history,
    comparison,
    scenarios,
    result,
    byMethod,
    ofMethod,
    netOf,
    issuesOf,
    nets,
    issuesByMethod,
    undecidedPrimary,
    chosenSc,
    channelNames,
    presetOptions,
    copyOptions,
    diff,
    directSc,
    breakEven,
    priceStrip,
    choiceOutdated,
    resultActual,
    resultCostDiffs,
    templates,
    posted,
    postedSummary,
    postedDelta,
    postedVsAsking,
    askingEligibleCount: askingAmounts.length,
    offers,
    offerCounts,
    offerBuybackNet,
    acceptedOffers,
    timeline,
    basisOptions,
    listingPrice,
    draft,
  };
}

export type ItemView = ReturnType<typeof loadItemView>;
