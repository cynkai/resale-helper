import type { Metadata } from "next";
import { scenarioLabel } from "@/lib/domain/scenario";
import Link from "next/link";
import { Badge } from "@/components/ui";
import { getDb } from "@/lib/db/client";
import { listPostedPricesByItem, listSaleReviews } from "@/lib/db/repo";
import { countPurchaseOutcomes, vsPurchase } from "@/lib/domain/purchase";
import { countSoldVsFirstPosted, postedAtSale, postedOnSoldChannel, soldVsFirstPosted } from "@/lib/domain/posted-price";
import { formatMoney } from "@/lib/domain/money";
import { COST_LABEL } from "@/lib/domain/net";
import {
  COST_KEYS,
  costItemDiffs,
  countCostItemOutcomes,
} from "@/lib/domain/review";
import { isMonthKey, monthsWithRecords, soldMonth } from "@/lib/domain/review";
import { channelKey, channelOutcome, countChannelOutcomes, countOutcomes, countTimeOutcomes, groupOutcomes, reviewRow, type OutcomeGroup } from "@/lib/domain/review";
import { CATEGORY_LABEL, SALE_METHOD_LABEL } from "@/lib/domain/types";
import { isDemoMode } from "@/lib/mode";
import { reportCsvHref } from "@/lib/report-export";

export const metadata: Metadata = { title: "판매 결과 돌아보기" };

function signed(n: number | null, unit: "won" | "min"): string {
  if (n === null) return "—";
  const sign = n > 0 ? "+" : "";
  return unit === "won" ? `${sign}${formatMoney(n)}` : `${sign}${n}분`;
}

function tone(n: number | null): string {
  if (n === null || n === 0) return "";
  return n > 0 ? "text-teal-900" : "text-red-800";
}

function GroupTable({ title, head, groups, label }: { title: string; head: string; groups: OutcomeGroup[]; label: (key: string) => string }) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold">{title}</h3>
      <table className="mt-1 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-stone-300 text-left text-xs text-stone-600">
            <th scope="col" className="py-1 pr-2 font-medium">{head}</th>
            <th scope="col" className="px-2 py-1 text-right font-medium">기록</th>
            <th scope="col" className="px-2 py-1 text-right font-medium">많음</th>
            <th scope="col" className="px-2 py-1 text-right font-medium">같음</th>
            <th scope="col" className="px-2 py-1 text-right font-medium">적음</th>
            <th scope="col" className="py-1 pl-2 text-right font-medium">비교 불가</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-200">
          {groups.map((g) => (
            <tr key={g.key}>
              <th scope="row" className="py-1 pr-2 text-left font-normal">{label(g.key)}</th>
              <td className="px-2 py-1 text-right">{g.total}</td>
              <td className="px-2 py-1 text-right">{g.counts.ABOVE}</td>
              <td className="px-2 py-1 text-right">{g.counts.EQUAL}</td>
              <td className="px-2 py-1 text-right">{g.counts.BELOW}</td>
              <td className="py-1 pl-2 text-right">{g.counts.UNKNOWN}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function ResultsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const demo = await isDemoMode();
  const sp = await searchParams;
  const exportModeChanged = sp.exportModeChanged === "1";
  const allRows = listSaleReviews(getDb(), demo);
  const month = isMonthKey(sp.month) ? sp.month : null;
  const recordedMonths = monthsWithRecords(allRows.map((r) => r.result.soldDate));
  const postedByItem = listPostedPricesByItem(getDb(), demo);
  const months = month && !recordedMonths.includes(month) ? [...recordedMonths, month].sort().reverse() : recordedMonths;
  const rows = allRows.filter((r) => month === null || soldMonth(r.result.soldDate) === month).map((r) => ({
    ...r,
    posted: postedAtSale(postedByItem.get(r.item.id) ?? [], r.result.soldDate),
    channelPosted: postedOnSoldChannel(postedByItem.get(r.item.id) ?? [], r.result.soldDate, r.result.channel),
    review: reviewRow({
      chosenSaleAmount: r.item.chosenSaleAmount,
      chosenNetAmount: r.item.chosenNetAmount,
      expectedMinutes: r.expectedMinutes,
      amount: r.result.amount,
      costTotal: r.result.costTotal,
      minutesSpent: r.result.minutesSpent,
    }),
  }));
  const counts = countOutcomes(rows.map((r) => r.review));
  // 비용 항목별: 실제 비용을 항목별로 적은 기록만 선택 당시 어림값과 견준다.
  const costRows = rows
    .map((r) => {
      const actual = { fee: r.result.feeActual, shipping: r.result.shippingActual, packing: r.result.packingActual, transport: r.result.transportActual };
      if (!COST_KEYS.some((k) => actual[k] !== null)) return null;
      return costItemDiffs(r.item.chosenEstimate?.costs ?? null, actual);
    })
    .filter((x) => x !== null);
  const costCounts = countCostItemOutcomes(costRows);
  // 처음 올린 가격과 실제 판매금액: 올린 가격을 적어 둔 기록만 본다.
  const postedCounts = countSoldVsFirstPosted(
    rows.flatMap((r) => r.posted ? [soldVsFirstPosted(r.posted.first, r.result.amount)] : []),
  );
  const postedTotal = postedCounts.BELOW + postedCounts.EQUAL + postedCounts.ABOVE;
  const channelPostedCounts = countSoldVsFirstPosted(
    rows.flatMap((r) => r.channelPosted ? [soldVsFirstPosted(r.channelPosted.first, r.result.amount)] : []),
  );
  const channelPostedTotal = channelPostedCounts.BELOW + channelPostedCounts.EQUAL + channelPostedCounts.ABOVE;
  // 산 가격과 실제 실수령액: 둘 다 아는 기록만 본다.
  const purchaseDiffs = rows.flatMap((r) => {
    const d = vsPurchase(r.review.actualNet, r.item.purchaseAmount);
    return d === null ? [] : [d];
  });
  const purchaseCounts = countPurchaseOutcomes(purchaseDiffs);
  const timeCounts = countTimeOutcomes(rows.map((r) => r.review));
  const channelCounts = countChannelOutcomes(rows.map((r) => channelOutcome(r.plannedChannel, r.result.channel)));
  type Row = (typeof rows)[number];
  const review = (r: Row) => r.review;
  const byCategory = groupOutcomes(rows, (r) => r.item.category, review);
  const byMethod = groupOutcomes(rows, (r) => r.item.chosenMethod ?? "NONE", review);
  const byMonth = groupOutcomes(rows, (r) => soldMonth(r.result.soldDate), review).sort((a, b) => b.key.localeCompare(a.key));
  const byChannel = groupOutcomes(rows, (r) => channelKey(r.result.channel), review);
  // 판매처 표시 이름은 그 묶음에서 처음 나온 표기
  const channelName = new Map<string, string>();
  for (const r of rows) if (!channelName.has(channelKey(r.result.channel))) channelName.set(channelKey(r.result.channel), r.result.channel.trim());

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">판매 결과 돌아보기{demo ? " (데모)" : ""}</h1>
      {exportModeChanged ? (
        <p className="warn" role="alert">사용 모드가 바뀌어 현재 모드의 판매 결과를 표시했습니다. 내용을 확인한 뒤 CSV를 다시 받아 주세요.</p>
      ) : null}
      <p className="notice">
        판매 방법을 고를 때의 예상과, 팔고 난 뒤 직접 기록한 결과를 물건별로 비교합니다. 실제 결과는 내가 기록한 값이며 외부에서 검증된 거래가격이 아닙니다.
        물건마다 기준과 비용 항목이 달라 금액을 합친 총액은 보여 주지 않습니다.
      </p>

      {months.length > 1 || month !== null ? (
        <nav aria-label="판매한 달로 보기" className="flex flex-wrap gap-2 text-sm" data-testid="month-filter">
          <Link
            href="/results"
            aria-current={month === null ? "true" : undefined}
            className={`rounded-full border px-3 py-1 ${month === null ? "border-teal-800 bg-teal-50 font-medium" : "border-stone-300 bg-white hover:bg-stone-100"}`}
          >
            전체 {allRows.length}
          </Link>
          {months.map((mo) => (
            <Link
              key={mo}
              href={`/results?month=${mo}`}
              aria-current={month === mo ? "true" : undefined}
              className={`rounded-full border px-3 py-1 ${month === mo ? "border-teal-800 bg-teal-50 font-medium" : "border-stone-300 bg-white hover:bg-stone-100"}`}
            >
              {mo} {allRows.filter((r) => soldMonth(r.result.soldDate) === mo).length}
            </Link>
          ))}
        </nav>
      ) : null}
      {allRows.length > 0 || month !== null || exportModeChanged ? (
        <p className="text-sm">
          <a href={reportCsvHref("results", demo, month ? `month=${month}` : "")} className="underline">
            이 기록을 CSV로 받기
          </a>{" "}
          <span className="text-stone-600">— 물건별 값만 담고 합계는 없습니다.</span>
        </p>
      ) : null}

      {rows.length === 0 ? (
        <div className="card py-10 text-center">
          {month ? (
            <p className="font-medium">{month}에 기록한 판매 결과가 없습니다.</p>
          ) : (
            <>
              <p className="font-medium">아직 기록한 판매 결과가 없습니다.</p>
              <p className="mt-1 text-sm text-stone-600">물건 상세 화면의 ‘5. 판매 결과’에서 실제로 판 금액을 기록하면 여기에 모입니다.</p>
              <Link href="/" className="btn mt-4">
                내 물건 보기
              </Link>
            </>
          )}
        </div>
      ) : (
        <>
          <section aria-label="요약" className="card text-sm" data-testid="review-counts">
            <p>
              기록 {rows.length}건 — 실수령액이 예상보다 <strong>많음 {counts.ABOVE}건</strong>, <strong>같음 {counts.EQUAL}건</strong>,{" "}
              <strong>적음 {counts.BELOW}건</strong>, 비교 불가 {counts.UNKNOWN}건
            </p>
            <p className="mt-1" data-testid="time-counts">
              걸린 시간이 어림보다 <strong>많음 {timeCounts.OVER}건</strong>, <strong>같음 {timeCounts.EQUAL}건</strong>,{" "}
              <strong>적음 {timeCounts.UNDER}건</strong>, 비교 불가 {timeCounts.UNKNOWN}건
            </p>
            {channelCounts.SAME + channelCounts.DIFFERENT > 0 ? (
              <p className="mt-1" data-testid="channel-counts">
                고를 때 적어 둔 판매처와 <strong>같은 곳에서 판 것 {channelCounts.SAME}건</strong>, <strong>다른 곳 {channelCounts.DIFFERENT}건</strong>
                , 적어 둔 이름 없음 {channelCounts.UNKNOWN}건
              </p>
            ) : null}
            {postedTotal > 0 ? (
              <p className="mt-1" data-testid="posted-counts">
                올린 가격을 적어 둔 {postedTotal}건 — 전체 판매처 중 처음 올린 가격보다 <strong>낮게 판 것 {postedCounts.BELOW}건</strong>,{" "}
                <strong>같게 {postedCounts.EQUAL}건</strong>, <strong>높게 {postedCounts.ABOVE}건</strong>
              </p>
            ) : null}
            <p className="mt-1" data-testid="posted-channel-counts">
              실제 판매처의 첫 게시 가격과 비교한 {channelPostedTotal}건 — <strong>낮게 판 것 {channelPostedCounts.BELOW}건</strong>,{" "}
              <strong>같게 {channelPostedCounts.EQUAL}건</strong>, <strong>높게 {channelPostedCounts.ABOVE}건</strong>, 비교 불가 {rows.length - channelPostedTotal}건
            </p>
            {purchaseDiffs.length > 0 ? (
              <p className="mt-1" data-testid="purchase-counts">
                산 가격을 적어 둔 {purchaseDiffs.length}건 — 실수령액이 산 가격보다 <strong>많음 {purchaseCounts.ABOVE}건</strong>,{" "}
                <strong>같음 {purchaseCounts.EQUAL}건</strong>, <strong>적음 {purchaseCounts.BELOW}건</strong>
              </p>
            ) : null}
            {counts.UNKNOWN > 0 ? (
              <p className="mt-1 text-stone-600">
                비교 불가: 판매 방법을 고르지 않았거나, 선택 당시 또는 실제 비용을 모르는 기록입니다.
              </p>
            ) : null}
          </section>

          {costRows.length > 0 ? (
            <section aria-label="비용 항목별" className="card text-sm" data-testid="cost-item-counts">
              <h2 className="font-semibold">비용 항목별 (실제 비용을 항목별로 적은 {costRows.length}건)</h2>
              <p className="mt-1 text-xs text-stone-600">
                고른 계산에 어림해 둔 비용과 실제 비용을 항목별로 견준 건수입니다. 금액은 더하거나 평균 내지 않습니다. 어림이나 실제를 모르는 항목은 비교 불가입니다.
              </p>
              <table className="mt-2 w-full max-w-xl text-sm">
                <thead className="text-xs text-stone-600">
                  <tr>
                    <th scope="col" className="py-1 pr-2 text-left font-medium">항목</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">어림보다 더 듦</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">같음</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">덜 듦</th>
                    <th scope="col" className="py-1 pl-2 text-right font-medium">비교 불가</th>
                  </tr>
                </thead>
                <tbody>
                  {COST_KEYS.map((k) => (
                    <tr key={k} className="border-t border-stone-200" data-testid={`cost-item-${k}`}>
                      <th scope="row" className="py-1 pr-2 text-left font-normal">{COST_LABEL[k]}</th>
                      <td className="px-2 py-1 text-right">{costCounts[k].OVER}</td>
                      <td className="px-2 py-1 text-right">{costCounts[k].EQUAL}</td>
                      <td className="px-2 py-1 text-right">{costCounts[k].UNDER}</td>
                      <td className="py-1 pl-2 text-right">{costCounts[k].UNKNOWN}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          <section aria-label="묶어 보기" className="card space-y-4" data-testid="review-groups">
            <div>
              <h2 className="font-semibold">묶어 보기</h2>
              <p className="mt-1 text-xs text-stone-600">
                실수령액이 예상보다 많았는지·적었는지의 건수만 셉니다. 묶음 안에서도 금액은 더하거나 평균 내지 않습니다. 건수가 적으면 경향이라고 보기 어렵습니다.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <GroupTable title="카테고리별" head="카테고리" groups={byCategory} label={(k) => CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] ?? k} />
              <GroupTable
                title="고른 방법별"
                head="방법"
                groups={byMethod}
                label={(k) => (k === "NONE" ? "방법 선택 안 함" : SALE_METHOD_LABEL[k as keyof typeof SALE_METHOD_LABEL])}
              />
              {month === null && months.length > 1 ? (
                <GroupTable title="판매한 달별" head="달" groups={byMonth} label={(k) => k} />
              ) : null}
              <GroupTable title="판매처별" head="판매처(내가 적은 이름)" groups={byChannel} label={(k) => channelName.get(k) ?? k} />
            </div>
          </section>

          <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <caption className="sr-only">판매 결과와 예상 비교</caption>
              <thead>
                <tr className="border-b border-stone-300 text-left text-xs text-stone-600">
                  <th scope="col" className="px-3 py-2 font-medium">물건</th>
                  <th scope="col" className="px-3 py-2 font-medium">판매</th>
                  <th scope="col" className="px-3 py-2 font-medium">판매금액 (예상 → 실제)</th>
                  <th scope="col" className="px-3 py-2 font-medium">실수령액 (예상 → 실제)</th>
                  <th scope="col" className="px-3 py-2 font-medium">시간 (어림 → 실제)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {rows.map(({ item, result, expectedMinutes, plannedChannel, review, posted, channelPosted }) => (
                  <tr key={result.id} data-testid={`review-${item.id}`}>
                    <td className="px-3 py-2 align-top">
                      <Link href={`/items/${item.id}#result`} className="font-medium underline">
                        {item.name}
                      </Link>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {item.isDemo ? <Badge tone="amber">가상</Badge> : null}
                        <Badge>{CATEGORY_LABEL[item.category]}</Badge>
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      {result.soldDate}
                      <div className="text-xs text-stone-600">{result.channel}</div>
                      <div className="text-xs text-stone-600">
                        {item.chosenMethod ? `선택: ${scenarioLabel(SALE_METHOD_LABEL[item.chosenMethod], plannedChannel ?? "")}` : "방법 선택 안 함"}
                      </div>
                      {channelOutcome(plannedChannel, result.channel) === "DIFFERENT" ? (
                        <div className="text-xs text-amber-900">적어 둔 판매처와 다른 곳에서 판매</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {item.chosenSaleAmount !== null ? formatMoney(item.chosenSaleAmount) : "—"} → {formatMoney(result.amount)}
                      <div className={`text-xs ${tone(review.saleDiff)}`}>{signed(review.saleDiff, "won")}</div>
                      {posted ? (
                        <div className="text-xs text-stone-600" data-testid={`posted-first-${item.id}`}>
                          전체 판매처 중 처음 올린 가격 {formatMoney(posted.first)}
                          {posted.lowered > 0 ? ` · ${posted.lowered}번 내림(같은 판매처의 직전 가격 기준)` : ""}
                          {posted.daysToSale !== null ? (
                            <span className="block" data-testid={`days-to-sell-${item.id}`}>
                              {posted.daysToSale === 0 ? "처음 올린 날 판매" : `처음 올린 날(${posted.firstDate})부터 ${posted.daysToSale}일 만에 판매`}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="text-xs text-stone-600" data-testid={`posted-channel-${item.id}`}>
                        {channelPosted ? (
                          <>
                            실제 판매처({result.channel.trim()}) 첫 게시 가격
                            {posted?.first === channelPosted.first && posted.firstDate === channelPosted.firstDate
                              ? "은 전체 첫 기록과 같음"
                              : ` ${formatMoney(channelPosted.first)}`}
                            {" · 판매금액 차이 "}{signed(result.amount - channelPosted.first, "won")}
                            <span className="block">
                              {channelPosted.singlePost
                                ? `판매일까지 이 판매처의 게시 기록은 이 한 건입니다(${channelPosted.lastDate}).`
                                : `판매일까지 마지막 게시 가격 ${formatMoney(channelPosted.last)} (${channelPosted.lastDate}) · 판매금액 차이 ${signed(result.amount - channelPosted.last, "won")}`}
                            </span>
                          </>
                        ) : (
                          channelKey(result.channel) === ""
                            ? "판매처 이름이 없어 게시 가격을 비교할 수 없습니다."
                            : "판매일까지 실제 판매처에 올린 가격 기록이 없어 비교할 수 없습니다."
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 align-top">
                      {item.chosenNetAmount !== null ? formatMoney(item.chosenNetAmount) : "모름"} →{" "}
                      {review.actualNet !== null ? formatMoney(review.actualNet) : "모름"}
                      <div className={`text-xs ${tone(review.netDiff)}`}>{signed(review.netDiff, "won")}</div>
                      {vsPurchase(review.actualNet, item.purchaseAmount) !== null ? (
                        <div className="text-xs text-stone-600" data-testid={`purchase-${item.id}`}>
                          산 가격 {formatMoney(item.purchaseAmount!)} 대비 {signed(vsPurchase(review.actualNet, item.purchaseAmount), "won")}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {expectedMinutes !== null ? `${expectedMinutes}분` : "모름"} →{" "}
                      {result.minutesSpent !== null ? `${result.minutesSpent}분` : "모름"}
                      <div className="text-xs text-stone-700">{signed(review.minutesDiff, "min")}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
