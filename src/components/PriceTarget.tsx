import type { priceTargetFields } from "@/lib/db/repo";
import { CATEGORY_LABEL, CONDITION_LABEL, TRI_TEXT } from "@/lib/domain/types";

type Target = ReturnType<typeof priceTargetFields> & { id: number };

export function PriceTarget({ item, expanded = false }: { item: Target; expanded?: boolean }) {
  return (
    <details open={expanded} className="wrap-anywhere rounded-md border border-stone-200 p-3 text-sm" data-testid="price-target">
      <summary className="cursor-pointer">
        비교할 내 물건 #{item.id} · {expanded && `${item.name} · `}{CATEGORY_LABEL[item.category]} · {item.identifier ?? "식별정보 없음"} · {CONDITION_LABEL[item.condition]}
      </summary>
      <div className="mt-2 space-y-1 whitespace-pre-wrap text-stone-700">
        {item.category === "BOOK" ? (
          <>
            <p>저자 {item.author ?? "미입력"} · 출판사 {item.publisher ?? "미입력"} · 판본 {item.edition ?? "미입력"}</p>
            <p>필기 {TRI_TEXT[item.hasWriting]} · 밑줄 {TRI_TEXT[item.hasUnderline]} · 파손 {TRI_TEXT[item.hasDamage]} · 부록 {TRI_TEXT[item.hasSupplement]}</p>
          </>
        ) : null}
        <p>구성품 {item.components ?? "미입력"}</p>
        <p>하자 {item.defects ?? "미입력"}</p>
      </div>
    </details>
  );
}
