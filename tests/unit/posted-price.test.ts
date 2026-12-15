import { describe, expect, it } from "vitest";
import { postedAtSale, postedDeltas, postedOnSoldChannel, summarizePosted } from "@/lib/domain/posted-price";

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

  it("실제로 판 판매처의 첫 가격은 다른 판매처의 최초 가격과 구분한다", () => {
    // Given: A에서 먼저 올렸고 B에서 판매한 다중 판매처 이력.
    // When: 공백을 정리한 B의 판매 당시 이력을 조회한다.
    const summary = postedOnSoldChannel(rows, "2026-01-04", " 장터   B ");
    // Then: A의 3만 원 대신 B의 2만 원부터 비교한다.
    expect(summary).toEqual({ first: 20000, firstDate: "2026-01-02", last: 22000, lastDate: "2026-01-04", singlePost: false });
  });

  it("같은 날 기록은 입력 순서로 정리하고 판매 뒤의 기록은 제외한다", () => {
    // Given: 대소문자가 다른 같은 판매처의 이력과 판매 이후 기록.
    const history = [
      { id: 3, postedDate: "2026-01-02", amount: 10000, channel: "Market A" },
      { id: 2, postedDate: "2026-01-01", amount: 22000, channel: "market a" },
      { id: 1, postedDate: "2026-01-01", amount: 25000, channel: "Market A" },
    ];
    // When: 최초 게시 당일의 판매와 비교한다.
    const summary = postedOnSoldChannel(history, "2026-01-01", " MARKET A ");
    // Then: 최초 입력 2만5천 원을 기준으로 삼는다.
    expect(summary).toEqual({ first: 25000, firstDate: "2026-01-01", last: 22000, lastDate: "2026-01-01", singlePost: false });
  });

  it("같은 날짜·금액의 재게시도 서로 다른 기록으로 구분한다", () => {
    const first = { id: 1, postedDate: "2026-01-02", amount: 20000, channel: "장터 B" };
    const summary = { first: 20000, firstDate: first.postedDate, last: 20000, lastDate: first.postedDate };
    expect(postedOnSoldChannel([first], first.postedDate, first.channel)).toEqual({ ...summary, singlePost: true });
    expect(postedOnSoldChannel([{ ...first, id: 2 }, first], first.postedDate, first.channel)).toEqual({ ...summary, singlePost: false });
  });

  it.each(["", "  ", "다른 매입업체", "Market C"])("판매처 %j의 게시 이력을 확인할 수 없으면 다른 기록으로 대체하지 않는다", (channel) => {
    // Given: 판매처 미입력 게시 기록까지 있지만 해당 판매처 이력은 없다.
    const history = [...rows, { id: 5, postedDate: "2026-01-01", amount: 5000, channel: "" }];
    // When: 실제 판매처의 이력을 조회한다.
    const summary = postedOnSoldChannel(history, "2026-01-04", channel);
    // Then: 알 수 없는 비교 기준은 null이다.
    expect(summary).toBeNull();
  });

  it("같은 판매처 기록이 판매일 이후에만 있으면 비교하지 않는다", () => {
    // Given: B의 게시 기록은 1월 2일부터 있다.
    // When: 1월 1일 판매 결과를 돌아본다.
    const summary = postedOnSoldChannel(rows, "2026-01-01", "장터 B");
    // Then: 미래 게시 가격을 소급 적용하지 않는다.
    expect(summary).toBeNull();
  });
});
