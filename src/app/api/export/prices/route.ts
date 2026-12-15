import { getDb } from "@/lib/db/client";
import { exportRows, getItem, listPrices } from "@/lib/db/repo";
import { buildComparison } from "@/lib/domain/compare";
import { buildCsv } from "@/lib/domain/csv";
import { readPriceView, visiblePriceRows } from "@/lib/domain/price-view";
import { isDemoMode } from "@/lib/mode";
import { redirectStaleExport } from "@/lib/report-export";
import { todayYmd } from "@/lib/today";

// 가격 자료 CSV 내보내기. 현재 모드(실제/데모)의 자료만 내보내며 둘을 섞지 않는다.
export async function GET(req: Request) {
  const demo = await isDemoMode();
  const params = new URL(req.url).searchParams;
  const scope = params.get("scope");
  const rawId = params.get("itemId");
  const filterKeys = ["days", "sort", "hide"];
  const repeated = ["scope", "itemId", ...filterKeys].some(key => params.getAll(key).length > 1);
  const view = readPriceView({
    days: params.get("days") ?? undefined,
    sort: params.get("sort") ?? undefined,
    hide: params.get("hide") ?? undefined,
  });
  const scopeValid = scope === null
    ? !filterKeys.some(key => params.has(key))
    : scope === "visible" && rawId !== null;
  if (repeated || view.invalid || !scopeValid) {
    return new Response("가격 자료 보기 조건을 확인해 주세요.", { status: 400 });
  }
  const stale = redirectStaleExport("/", params, demo, "", scope === "visible");
  if (stale) return stale;
  const db = getDb();
  const item = rawId !== null && /^\d{1,12}$/.test(rawId) ? getItem(db, demo, Number(rawId)) : undefined;
  if (rawId !== null && !item) {
    return new Response("물건을 찾을 수 없습니다.", { status: 404 });
  }
  const today = todayYmd();
  const rows = scope === "visible" && item
    ? buildComparison(item, listPrices(db, item.id, demo), today, view.windowDays).groups.flatMap(group =>
        visiblePriceRows(group, view.priceSort, view.hideExcluded).map(({ record }) => ({ ...record, itemName: item.name })))
    : exportRows(db, demo, item?.id);
  const csv = buildCsv(rows);
  const name = `${demo ? "DEMO-" : ""}prices-${scope === "visible" ? "view-" : ""}${item?.id ?? "all"}-${today}.csv`;
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
