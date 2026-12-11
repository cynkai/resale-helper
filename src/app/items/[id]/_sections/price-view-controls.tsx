"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { PRICE_SORT_LABEL, PRICE_SORTS } from "@/lib/domain/compare";
import { withInventoryList } from "@/lib/domain/next-step";
import { PRICE_WINDOWS, withPriceView, type PriceView } from "@/lib/domain/price-view";

export function PriceViewControls({ itemId, demo, listQuery, view, excludedCount }: {
  itemId: number;
  demo: boolean;
  listQuery: string;
  view: PriceView;
  excludedCount: number;
}) {
  const router = useRouter();
  const [selected, select] = useOptimistic(view);
  const [pending, startTransition] = useTransition();
  const fullExport = `/api/export/prices?${new URLSearchParams({ itemId: String(itemId), mode: demo ? "demo" : "real" })}`;
  const currentExport = withPriceView(`${fullExport}&scope=visible`, selected);

  function filterLink(change: Partial<PriceView>) {
    const next = { ...selected, ...change };
    const href = withInventoryList(withPriceView(`/items/${itemId}`, next), listQuery) + "#prices";
    return {
      href,
      onNavigate(event: { preventDefault: () => void }) {
        event.preventDefault();
        startTransition(() => {
          select(next);
          router.push(href);
        });
      },
    };
  }

  return (
    <nav aria-label="가격 자료 보기 조건" aria-busy={pending}>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-stone-700">기준 기간(확인일):</span>
        {PRICE_WINDOWS.map(({ value, label }) => (
          <Link key={value} {...filterLink({ windowParam: value })}
            aria-current={value === selected.windowParam ? "true" : undefined}
            className={`rounded-full border px-2.5 py-0.5 ${value === selected.windowParam ? "border-teal-800 bg-teal-800 text-white" : "border-stone-300 bg-white hover:bg-stone-100"}`}>
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="price-sort">
        <span className="text-stone-700">보기 순서:</span>
        {PRICE_SORTS.map(sort => (
          <Link key={sort} {...filterLink({ priceSort: sort })}
            aria-current={sort === selected.priceSort ? "true" : undefined}
            className={`rounded-full border px-2.5 py-0.5 ${sort === selected.priceSort ? "border-teal-800 bg-teal-50 font-medium" : "border-stone-300 bg-white hover:bg-stone-100"}`}>
            {PRICE_SORT_LABEL[sort]}
          </Link>
        ))}
        {excludedCount > 0 ? (
          <Link {...filterLink({ hideExcluded: !selected.hideExcluded })} className="underline" data-testid="toggle-excluded">
            {selected.hideExcluded ? `제외된 자료 ${excludedCount}건 보이기` : "제외된 자료 숨기기"}
          </Link>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={currentExport} className="btn">현재 보기 CSV</a>
        <a href={fullExport} className="btn">전체 자료 CSV</a>
      </div>
      {pending ? <p role="status" className="text-sm text-stone-700">선택한 조건으로 표를 갱신하고 있습니다.</p> : null}
    </nav>
  );
}
