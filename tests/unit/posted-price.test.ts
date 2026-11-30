import { describe, expect, it } from "vitest";
import { postedAtSale, postedDeltas, summarizePosted } from "@/lib/domain/posted-price";

describe("판매처별 올린 가격 변화", () => {
  const rows = [
    { id: 4, postedDate: "2026-01-04", amount: 22000, channel: "장터 B" },
    { id: 2, postedDate: "2026-01-02", amount: 20000, channel: "장터 B" },
    { id: 3, postedDate: "2026-01-03", amount: 25000, channel: "market a" },
    { id: 1, postedDate: "2026-01-01", amount: 30000, channel: " Market   A " },
  ];

  it("다른 판매처 기록이 끼어 있어도 같은 판매처의 날짜순 직전 기록과 비교한다", () => {
    // Given: 입력 순서와 날짜순이 다르고 같은 판매처 이름에 공백·대소문자 차이가 있다.
    // When: 기록별 변화 금액을 계산한다.
    const deltas = postedDeltas(rows);
    // Then: 각 판매처의 첫 기록은 비교하지 않고 A는 5천 원 인하, B는 2천 원 인상이다.
    expect([...deltas.entries()]).toEqual([[1, null], [2, null], [3, -5000], [4, 2000]]);
  });

  it("판매처가 바뀐 첫 기록을 인하·인상 횟수에 넣지 않는다", () => {
    // Given: 두 판매처에서 각각 한 번 가격을 바꾼 이력.
    // When: 물건 전체 이력을 요약한다.
    const summary = summarizePosted(rows);
    // Then: 전체의 처음·최근 금액은 유지하고 판매처별 실제 변경만 센다.
    expect(summary).toEqual({ first: 30000, firstDate: "2026-01-01", latest: 22000, lowered: 1, raised: 1 });
  });

  it("판매일 이후 변경을 빼고 판매 당시 판매처별 인하 횟수를 센다", () => {
    // Given: 판매 이후에 같은 판매처에서 다시 내린 기록이 있다.
    const history = [...rows, { id: 5, postedDate: "2026-01-06", amount: 23000, channel: "Market A" }];
    // When: 1월 4일의 판매 결과를 돌아본다.
    const summary = postedAtSale(history, "2026-01-04");
    // Then: 판매 당시 인하는 한 번이고 처음 올린 날부터 3일이다.
    expect(summary).toEqual({ first: 30000, firstDate: "2026-01-01", latest: 22000, lowered: 1, raised: 1, daysToSale: 3 });
  });

  it("판매처 미입력 기록은 따로 묶고 같은 날은 기록한 순서로 비교한다", () => {
    // Given: 이름 없는 기록 사이에 이름 있는 판매처의 기록이 있다.
    const unnamed = [
      { id: 4, postedDate: "2026-01-01", amount: 19000, channel: " " },
      { id: 2, postedDate: "2026-01-01", amount: 21000, channel: "장터" },
      { id: 1, postedDate: "2026-01-01", amount: 20000 },
      { id: 3, postedDate: "2026-01-01", amount: 20000, channel: "" },
    ];
    // When: 기록별 변화 금액을 계산한다.
    const deltas = postedDeltas(unnamed);
    // Then: 이름 없는 기록끼리는 같은 금액과 천 원 인하만 기록한다.
    expect([...deltas.entries()]).toEqual([[1, null], [2, null], [3, 0], [4, -1000]]);
  });
});
