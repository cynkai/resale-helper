import { getDb } from "@/lib/db/client";
import { inventoryFilterParams, inventoryRows, parseInventoryFilter } from "@/lib/db/inventory";
import { listAllItems } from "@/lib/db/repo";
import { buildItemsCsv } from "@/lib/domain/items-csv";
import { isDemoMode } from "@/lib/mode";
import { redirectStaleExport } from "@/lib/report-export";
import { todayYmd } from "@/lib/today";

// 물건 목록 CSV 내보내기. 현재 모드(실제/데모)의 물건 정보만 담는다(가격 자료·계산·판매 결과는 담지 않는다).
export async function GET(req: Request) {
  const demo = await isDemoMode();
  const query = new URL(req.url).searchParams;
  // 화면에서 요청한 CSV만 조건과 정렬을 적용한다. 전체 내보내기는 기존 등록 순서를 쓴다.
  const scope = query.get("scope");
  const filter = scope === "visible" ? parseInventoryFilter(query) : null;
  const optionKeys = ["category", "status", "step", "sort"] as const;
  const filterKeys = ["q", ...optionKeys];
  const repeated = ["scope", ...filterKeys].some(key => query.getAll(key).length > 1);
  const invalidFilter = filter
    ? optionKeys.some(key => query.has(key) && query.get(key) !== filter[key])
    : scope !== null || filterKeys.some(key => query.has(key));
  if (repeated || invalidFilter) {
    return new Response("물건 목록의 내보내기 조건을 확인해 주세요.", { status: 400 });
  }
  const redirect = filter
    ? redirectStaleExport("/", query, demo, inventoryFilterParams(filter), true)
    : redirectStaleExport("/items/import", query, demo);
  if (redirect) return redirect;
  const db = getDb();
  const items = filter
    ? inventoryRows(db, demo, filter).rows.map((row) => row.item)
    : listAllItems(db, demo);
  const csv = buildItemsCsv(items);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${demo ? "DEMO-" : ""}${filter ? "items-view" : "items"}-${todayYmd()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
