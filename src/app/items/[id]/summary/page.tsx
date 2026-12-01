import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/client-bits";
import { PhotoImage } from "@/components/PhotoImage";
import { Badge } from "@/components/ui";
import { inventoryListContext } from "@/lib/db/inventory";
import { itemDetailHref } from "@/lib/domain/next-step";
import { getDb } from "@/lib/db/client";
import { listPhotos } from "@/lib/db/photos";
import { getItem, listPrices, listScenarios } from "@/lib/db/repo";
import { isQuoteExpired } from "@/lib/domain/compare";
import { formatMoney } from "@/lib/domain/money";
import { photoHref } from "@/lib/domain/photo";
import { computeNet } from "@/lib/domain/net";
import { BASIS_ISSUE_LABEL, basisIssues, chosenScenario, isChoiceOutdated, scenarioLabel } from "@/lib/domain/scenario";
import { CATEGORY_LABEL, CONDITION_LABEL, PRICE_TYPE_INFO, SALE_METHOD_LABEL, type TriState } from "@/lib/domain/types";
import { isDemoMode } from "@/lib/mode";
import { todayYmd } from "@/lib/today";
import { itemTitle } from "../meta";

const TRI: Record<TriState, string | null> = { YES: "있음", NO: "없음", UNKNOWN: null };
/** 한 장에 넣는 사진 수(앞에서부터). */
const SUMMARY_PHOTOS = 4;

// 물건 한 장 요약. 매입 매장에 가져가거나 인쇄해 두는 용도라 내 메모와 산 가격은 넣지 않는다.

export function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return itemTitle(params, "한 장 요약");
}

export default async function ItemSummaryPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ list?: string | string[] }>;
}) {
  const { listQuery } = inventoryListContext((await searchParams).list);
  const { id } = await params;
  const db = getDb();
  const demo = await isDemoMode();
  const item = /^\d+$/.test(id) ? getItem(db, demo, Number(id)) : undefined;
  if (!item) notFound();
  const today = todayYmd();
  const prices = listPrices(db, item.id);
  const pricesById = new Map(prices.map((price) => [price.id, price]));
  const quotes = prices.filter((p) => p.priceType === "BUYBACK_QUOTE").sort((a, b) => b.checkedDate.localeCompare(a.checkedDate) || b.id - a.id);
  const scenarios = listScenarios(db, item.id);
  const chosen = chosenScenario(item, scenarios);
  const choiceOutdated = isChoiceOutdated(item, chosen);
  const photos = listPhotos(db, item.id);
  const facts: [string, string | null][] = [
    ["품목", CATEGORY_LABEL[item.category]],
    [item.category === "BOOK" ? "ISBN" : "모델명", item.identifier],
    ["상태", CONDITION_LABEL[item.condition]],
    ["하자", item.defects],
    ["구성품", item.components],
    ...(item.category === "BOOK"
      ? ([
          ["저자", item.author],
          ["출판사", item.publisher],
          ["판본", item.edition],
          ["필기", TRI[item.hasWriting]],
          ["밑줄", TRI[item.hasUnderline]],
          ["파손", TRI[item.hasDamage]],
          ["부록", TRI[item.hasSupplement]],
        ] as [string, string | null][])
      : []),
  ];

  return (
    <div className="space-y-4" data-testid="item-summary">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href={itemDetailHref(item.id, listQuery)} className="underline">
          ← {item.name}
        </Link>
        <PrintButton />
      </div>
      <div className="card space-y-1">
        <h1 className="text-xl font-bold">{item.name}</h1>
        <p className="text-xs text-stone-600">
          {today} 기준 요약{demo ? " · 가상 데이터(데모)" : ""}. 내 메모와 산 가격은 넣지 않았습니다.
        </p>
        {item.isDemo ? <Badge tone="amber">가상 데이터</Badge> : null}
      </div>

      <section className="card" aria-labelledby="s-facts">
        <h2 id="s-facts" className="mb-2 font-semibold">물건 정보</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {facts
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="w-20 shrink-0 text-stone-600">{k}</dt>
                <dd className="whitespace-pre-wrap">{v}</dd>
              </div>
            ))}
        </dl>
      </section>

      {photos.length > 0 ? (
        <section className="card" aria-labelledby="s-photos">
          <h2 id="s-photos" className="mb-2 font-semibold">
            사진{" "}
            <span className="text-sm font-normal text-stone-600">
              {photos.length > SUMMARY_PHOTOS ? `(${photos.length}장 중 앞의 ${SUMMARY_PHOTOS}장)` : `(${photos.length}장)`}
            </span>
          </h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="summary-photos">
            {photos.slice(0, SUMMARY_PHOTOS).map((p, i) => (
              <li key={p.id}>
                <PhotoImage
                  src={photoHref(item.id, p.id, "thumb")}
                  width={p.thumbWidth}
                  height={p.thumbHeight}
                  alt={`${item.name} 사진 ${i + 1}`}
                  className="aspect-square w-full rounded border border-stone-200 bg-stone-100 object-contain"
                  eager
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card overflow-x-auto print:overflow-visible" aria-labelledby="s-quotes">
        <h2 id="s-quotes" className="mb-2 font-semibold">받은 매입 견적</h2>
        {quotes.length === 0 ? (
          <p className="text-sm text-stone-600">기록한 매입 견적이 없습니다.</p>
        ) : (
          <table className="w-full text-left text-sm" data-testid="summary-quotes">
            <thead className="text-xs text-stone-600">
              <tr>
                <th scope="col" className="py-1 pr-3 font-medium">업체</th>
                <th scope="col" className="py-1 pr-3 font-medium">금액</th>
                <th scope="col" className="py-1 pr-3 font-medium">확인일</th>
                <th scope="col" className="py-1 pr-3 font-medium">유효기간</th>
                <th scope="col" className="py-1 pr-3 font-medium">감액 조건</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} className="border-t border-stone-200 align-top">
                  <td className="py-1 pr-3">{q.sourceName}</td>
                  <td className="whitespace-nowrap py-1 pr-3">{formatMoney(q.amountMinor, q.currency)}</td>
                  <td className="whitespace-nowrap py-1 pr-3">{q.checkedDate}</td>
                  <td className="whitespace-nowrap py-1 pr-3">
                    {q.quoteValidUntil ?? "기록 없음"}
                    {isQuoteExpired(q, today) ? " (만료)" : ""}
                  </td>
                  <td className="py-1 pr-3">{q.deductionTerms ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-stone-600">{PRICE_TYPE_INFO.BUYBACK_QUOTE.help}</p>
      </section>

      <section className="card" aria-labelledby="s-calc">
        <h2 id="s-calc" className="mb-2 font-semibold">내 계산</h2>
        {scenarios.length === 0 ? (
          <p className="text-sm text-stone-600">저장한 계산이 없습니다.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {scenarios.map((sc) => {
              const basis = sc.basisPriceRecordId === null ? undefined : pricesById.get(sc.basisPriceRecordId);
              const issues = basisIssues(sc, basis, today);
              const net = computeNet(sc).net;
              return (
                <li key={sc.id}>
                  <strong>{scenarioLabel(SALE_METHOD_LABEL[sc.method], sc.channel)}</strong>
                  {chosen?.id === sc.id ? (choiceOutdated ? " · 고른 뒤 계산이 바뀜" : " · 고른 방법") : ""}
                  {issues.length > 0 ? (
                    <p className="text-amber-900">
                      저장 당시 기준 금액 {formatMoney(sc.saleAmount)} · 실수령액 재확인 필요.{" "}
                      {issues.map((issue) => BASIS_ISSUE_LABEL[issue]).join(" ")}
                    </p>
                  ) : (
                    <p>금액 {formatMoney(sc.saleAmount)} → 예상 실수령액 {net === null ? "계산 불완전(모르는 비용 있음)" : formatMoney(net)}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {item.chosenMethod && !chosen ? (
          <p className="mt-2 text-sm">
            선택 당시 방법은 {scenarioLabel(SALE_METHOD_LABEL[item.chosenMethod], item.chosenEstimate?.channel ?? item.chosenChannel ?? "")}입니다.
            현재 이 계산을 찾을 수 없습니다.
          </p>
        ) : null}
        <p className="mt-2 text-xs text-stone-600">내가 입력한 금액과 비용으로 한 계산이며 실제로 받을 금액을 보장하지 않습니다.</p>
      </section>
    </div>
  );
}
