import { notFound } from "next/navigation";
import { PostedPriceForm } from "@/components/client-bits";
import { getDb } from "@/lib/db/client";
import { inventoryListContext } from "@/lib/db/inventory";
import { getItem, getPostedPrice, listChannelNames, postedPriceRevision } from "@/lib/db/repo";
import { itemDetailHref } from "@/lib/domain/next-step";
import { readPriceView, withPriceView } from "@/lib/domain/price-view";
import { isDemoMode } from "@/lib/mode";
import { todayYmd } from "@/lib/today";
import { itemTitle } from "../../../meta";

export function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return itemTitle(params, "올린 가격 수정");
}

export default async function EditPostedPricePage({ params, searchParams }: {
  params: Promise<{ id: string; postedId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, postedId } = await params;
  if (!/^\d{1,12}$/.test(id) || !/^\d{1,12}$/.test(postedId)) notFound();
  const sp = await searchParams;
  const { listQuery } = inventoryListContext(sp.list);
  const view = readPriceView(sp);
  const db = getDb();
  const demo = await isDemoMode();
  const item = getItem(db, demo, Number(id));
  const row = item && getPostedPrice(db, demo, item.id, Number(postedId));
  if (!item || !row) notFound();
  const detailHref = `${withPriceView(itemDetailHref(item.id, listQuery), view)}#posted-${row.id}`;
  const initial = { postedDate: row.postedDate, amount: String(row.amount), channel: row.channel, memo: row.memo ?? "" };
  return (
    <div className="space-y-4">
      <a href={detailHref} className="text-sm underline">← {item.name}</a>
      <h1 className="text-xl font-bold">올린 가격 수정</h1>
      <div className="card">
        <PostedPriceForm key={row.id} itemId={item.id} today={todayYmd()} channelNames={listChannelNames(db, demo)}
          edit={{ id: row.id, revision: postedPriceRevision(row), initial, listQuery, view, detailHref }} />
      </div>
    </div>
  );
}
