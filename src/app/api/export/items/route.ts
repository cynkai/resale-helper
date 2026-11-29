import { getDb } from "@/lib/db/client";
import { inventoryFilterParams, inventoryRows, parseInventoryFilter } from "@/lib/db/inventory";
import { listAllItems } from "@/lib/db/repo";
import { buildItemsCsv } from "@/lib/domain/items-csv";
import { isDemoMode } from "@/lib/mode";
import { todayYmd } from "@/lib/today";

// 물건 목록 CSV 내보내기. 현재 모드(실제/데모)의 물건 정보만 담는다(가격 자료·계산·판매 결과는 담지 않는다).
export async function GET(req: Request) {
  const demo = await isDemoMode();
  const query = new URL(req.url).searchParams;
  // 화면에서 요청한 CSV만 조건과 정렬을 적용한다. 전체 내보내기는 기존 등록 순서를 쓴다.
  const filter = query.get("scope") === "visible" ? parseInventoryFilter(query) : null;
  // 주소의 모드는 화면을 그릴 때와 같은지 확인하는 데만 쓴다. 실제 읽을 모드는 쿠키로 정한다.
  if (filter && query.get("mode") !== (demo ? "demo" : "real")) {
    const back = inventoryFilterParams(filter);
    back.set("exportModeChanged", "1");
    return new Response(null, {
      status: 303,
      headers: { Location: `/?${back}`, "Cache-Control": "no-store" },
    });
  }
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
