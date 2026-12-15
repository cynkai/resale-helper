import { getDb } from "@/lib/db/client";
import { listPostedPricesByItem, listSaleReviews } from "@/lib/db/repo";
import { postedAtSale, postedOnSoldChannel } from "@/lib/domain/posted-price";
import { isMonthKey, soldMonth } from "@/lib/domain/review";
import { buildResultsCsv } from "@/lib/domain/report-csv";
import { scenarioLabel } from "@/lib/domain/scenario";
import { SALE_METHOD_LABEL } from "@/lib/domain/types";
import { isDemoMode } from "@/lib/mode";
import { redirectStaleExport } from "@/lib/report-export";
import { todayYmd } from "@/lib/today";

// 판매 결과 돌아보기의 물건별 기록을 CSV로 내보낸다. 현재 모드의 자료만. 합계 행은 없다.
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const months = query.getAll("month");
  if (months.length > 1 || (months.length === 1 && !isMonthKey(months[0]))) {
    return new Response("잘못된 판매 월 조건입니다. YYYY-MM 형식의 월을 하나만 지정해 주세요.", { status: 400 });
  }
  const month = months[0] ?? null;
  const demo = await isDemoMode();
  const redirect = redirectStaleExport("/results", query, demo, month ? `month=${month}` : "");
  if (redirect) return redirect;
  const db = getDb();
  const posted = listPostedPricesByItem(db, demo);
  const rows = listSaleReviews(db, demo)
    .filter((r) => month === null || soldMonth(r.result.soldDate) === month)
    .map((r) => {
      const history = postedAtSale(posted.get(r.item.id) ?? [], r.result.soldDate);
      const channelHistory = postedOnSoldChannel(posted.get(r.item.id) ?? [], r.result.soldDate, r.result.channel);
      return {
        itemId: r.item.id,
        name: r.item.name,
        category: r.item.category,
        soldDate: r.result.soldDate,
        channel: r.result.channel,
        chosen: r.item.chosenMethod ? scenarioLabel(SALE_METHOD_LABEL[r.item.chosenMethod], r.plannedChannel ?? "") : "",
        chosenSaleAmount: r.item.chosenSaleAmount,
        chosenNetAmount: r.item.chosenNetAmount,
        expectedMinutes: r.expectedMinutes,
        amount: r.result.amount,
        costTotal: r.result.costTotal,
        actualCosts: {
          fee: r.result.feeActual, shipping: r.result.shippingActual,
          packing: r.result.packingActual, transport: r.result.transportActual,
        },
        minutesSpent: r.result.minutesSpent,
        firstPostedPrice: history?.first ?? null,
        firstPostedDate: history?.firstDate ?? null,
        soldChannelFirstPostedPrice: channelHistory?.first ?? null,
        soldChannelFirstPostedDate: channelHistory?.firstDate ?? null,
        soldChannelLastPostedPrice: channelHistory?.last ?? null,
        soldChannelLastPostedDate: channelHistory?.lastDate ?? null,
        purchaseAmount: r.item.purchaseAmount,
        isDemo: r.item.isDemo,
      };
    });
  return new Response(buildResultsCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${demo ? "DEMO-" : ""}results-${month ?? "all"}-${todayYmd()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
