"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { TRIAGE_VERDICTS, VERDICT_LABEL, type TriageVerdict } from "@/lib/domain/triage";
import { triageFilterQuery, type TriageFilters as Filters } from "@/lib/domain/triage-filters";
import { CATEGORY_LABEL, type Category } from "@/lib/domain/types";

type FilterChange = { readonly verdict?: TriageVerdict | null; readonly category?: Category | null };

export function TriageFilters({ filters, counts, categories, total, shown }: {
  readonly filters: Filters;
  readonly counts: Readonly<Record<TriageVerdict, number>>;
  readonly categories: readonly Category[];
  readonly total: number;
  readonly shown: number;
}) {
  const router = useRouter();
  const [selected, select] = useOptimistic(filters);
  const [pending, startTransition] = useTransition();
  const pill = (active: boolean) =>
    `rounded-full border px-3 py-1 ${active ? "border-teal-800 bg-teal-50 font-medium" : "border-stone-300 bg-white hover:bg-stone-100"}`;
  const linkProps = (change: FilterChange) => {
    const next: Filters = {
      verdict: change.verdict === undefined ? selected.verdict : change.verdict ?? undefined,
      category: change.category === undefined ? selected.category : change.category ?? undefined,
    };
    const query = triageFilterQuery(next);
    const destination = query ? `/triage?${query}` : "/triage";
    return {
      href: destination,
      onNavigate: (event: { preventDefault: () => void }) => {
        event.preventDefault();
        startTransition(() => {
          select(next);
          router.push(destination);
        });
      },
    };
  };

  return (
    <nav aria-label="배분 표 거르기" aria-busy={pending} className="space-y-2 text-sm" data-testid="triage-filter">
      <div className="flex flex-wrap gap-2">
        <Link {...linkProps({ verdict: null })} aria-current={selected.verdict ? undefined : "true"} className={pill(!selected.verdict)}>
          모든 판단
        </Link>
        {TRIAGE_VERDICTS.filter(verdict => verdict === selected.verdict || counts[verdict] > 0).map(verdict => (
          <Link key={verdict} {...linkProps({ verdict })} aria-current={selected.verdict === verdict ? "true" : undefined} className={pill(selected.verdict === verdict)}>
            {VERDICT_LABEL[verdict]} {counts[verdict]}
          </Link>
        ))}
      </div>
      {categories.length > 1 || selected.category ? (
        <div className="flex flex-wrap gap-2">
          <Link {...linkProps({ category: null })} aria-current={selected.category ? undefined : "true"} className={pill(!selected.category)}>
            모든 카테고리
          </Link>
          {categories.map(category => (
            <Link key={category} {...linkProps({ category })} aria-current={selected.category === category ? "true" : undefined} className={pill(selected.category === category)}>
              {CATEGORY_LABEL[category]}
            </Link>
          ))}
        </div>
      ) : null}
      {pending ? <p role="status" className="text-stone-700">조건 적용 중입니다. 표와 표시 건수, CSV는 적용 전 결과입니다.</p> : null}
      {filters.verdict || filters.category ? (
        <p className="text-stone-700" data-testid="triage-shown">
          {total}개 중 {shown}개를 보고 있습니다.{" "}
          <Link {...linkProps({ verdict: null, category: null })} className="underline">모두 보기</Link>
        </p>
      ) : null}
    </nav>
  );
}
