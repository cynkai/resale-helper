import { notFound } from "next/navigation";
import { ItemForm } from "@/components/ItemForm";
import { inventoryListContext } from "@/lib/db/inventory";
import { getDb } from "@/lib/db/client";
import { getItem, getSaleResult, itemEditRevision } from "@/lib/db/repo";
import { isDemoMode } from "@/lib/mode";
import { itemTitle } from "../meta";

export function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return itemTitle(params, "수정");
}

export default async function EditItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ copied?: string; list?: string | string[] }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const copied = sp.copied === "1";
  const { listQuery } = inventoryListContext(sp.list);
  const item = /^\d+$/.test(id) ? getItem(getDb(), await isDemoMode(), Number(id)) : undefined;
  if (!item) notFound();
  const initial: Record<string, string> = {};
  for (const [k, v] of Object.entries(item)) if (typeof v === "string") initial[k] = v;
  if (item.purchaseAmount !== null) initial.purchaseAmount = String(item.purchaseAmount);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">물건 수정</h1>
      {copied ? (
        <p className="notice" data-testid="copied-notice">
          물건 정보만 베껴 새 물건으로 등록했습니다. 상태·하자·구성품이 이 물건과 다르면 고쳐 주세요. 가격 자료와 계산은 베끼지 않았으니 이 물건에
          맞게 따로 넣어 주세요.
        </p>
      ) : null}
      <div className="card">
        <ItemForm key={item.id} initial={initial} itemId={item.id} listQuery={listQuery} editRevision={itemEditRevision(item)} hasSaleResult={Boolean(getSaleResult(getDb(), item.id))} />
      </div>
    </div>
  );
}
