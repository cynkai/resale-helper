import { getDb } from "@/lib/db/client";
import { getTimeValuePerHour, listTriageCandidates } from "@/lib/db/repo";
import { buildTriageCsv } from "@/lib/domain/report-csv";
import { triageReportRows } from "@/lib/domain/triage";
import { filterTriageRows, readTriageFilters, triageFilterQuery } from "@/lib/domain/triage-filters";
import { isDemoMode } from "@/lib/mode";
import { redirectStaleExport } from "@/lib/report-export";
import { todayYmd } from "@/lib/today";

// 배분 화면의 물건별 판단을 CSV로 내보낸다. 현재 모드의 자료만, 화면과 같은 순서로. 합계 행은 없다.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const { filters, invalid } = readTriageFilters({ verdict: params.getAll("verdict"), category: params.getAll("category") });
  if (invalid) return new Response("잘못된 배분 조건입니다. 판단과 카테고리는 각각 하나만 지정해 주세요.", { status: 400 });
  const demo = await isDemoMode();
  const redirect = redirectStaleExport("/triage", params, demo, triageFilterQuery(filters));
  if (redirect) return redirect;
  const db = getDb();
  const today = todayYmd();
  const timeValue = getTimeValuePerHour(db, demo);
  const judgments = triageReportRows(listTriageCandidates(db, demo), timeValue, today);
  const rows = filterTriageRows(judgments, filters).map(({ item, result }) => ({
    itemId: item.id, name: item.name, category: item.category, status: item.status, isDemo: item.isDemo, result,
  }));
  const filename = [filters.verdict, filters.category, today].filter((field) => field !== undefined).join("-").toLowerCase();
  return new Response(buildTriageCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${demo ? "DEMO-" : ""}triage-${filename}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
