import { notFound } from "next/navigation";
import { PriceForm } from "@/components/PriceForm";
import { getDb } from "@/lib/db/client";
import { inventoryListContext } from "@/lib/db/inventory";
import { getItem, getPrice, listSourceNames, priceEditRevision, priceTargetRevision } from "@/lib/db/repo";
import { fxRateToPlain } from "@/lib/domain/fx";
import { minorToPlain } from "@/lib/domain/money";
import { readPriceView, withPriceView } from "@/lib/domain/price-view";
import { itemDetailHref } from "@/lib/domain/next-step";
import { isDemoMode } from "@/lib/mode";
import { itemTitle } from "../../../meta";
import { PriceTarget } from "@/components/PriceTarget";

export function generateMetadata({ params }: { params: Promise<{ id: string; priceId: string }> }) {
  return itemTitle(params, "가격 자료 수정");
}

export default async function EditPricePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; priceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, priceId } = await params;
  const sp = await searchParams;
  const { listQuery } = inventoryListContext(sp.list);
  const view = readPriceView(sp);
  const db = getDb();
  const demo = await isDemoMode();
  const item = /^\d+$/.test(id) ? getItem(db, demo, Number(id)) : undefined;
  const price = item && /^\d+$/.test(priceId) ? getPrice(db, item.id, Number(priceId)) : undefined;
  if (!item || !price) notFound();
  const initial: Record<string, string> = { amount: minorToPlain(price.amountMinor, price.currency) };
  for (const [k, v] of Object.entries(price)) if (typeof v === "string") initial[k] = v;
  if (price.fxRateE4 !== null) initial.fxRate = fxRateToPlain(price.fxRateE4);
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <a href={`${withPriceView(itemDetailHref(item.id, listQuery), view)}#prices`} className="underline">← {item.name}</a>
      </p>
      <h1 className="text-xl font-bold">가격 자료 수정</h1>
      {price.priceType === "VERIFIED_SALE" ? (
        <p className="warn">검증된 체결가는 직접 수정할 수 없습니다. 저장하려면 다른 유형을 골라야 합니다.</p>
      ) : null}
      <PriceTarget item={item} />
      <div className="card">
        <PriceForm
          key={price.id} itemId={item.id} priceId={price.id} listQuery={listQuery} view={view}
          targetRevision={priceTargetRevision(item)} editRevision={priceEditRevision(price)}
          initial={initial} sourceNames={listSourceNames(db, demo)}
        />
      </div>
    </div>
  );
}
