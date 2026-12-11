import { describe, expect, it } from "vitest";
import { breakEvenFor, checkupItem, countFindings, needsAttention, type CheckupPrice, type CheckupScenario } from "@/lib/domain/checkup";
import { OLD_DATA_DAYS } from "@/lib/domain/compare";

const TODAY = "2026-11-14";
const item = { category: "CONSOLE", identifier: "HAC-001", condition: "GOOD" } as const;
const price = (over: Partial<CheckupPrice> = {}): CheckupPrice => ({
  id: 1,
  priceType: "ASKING",
  amountMinor: 10000,
  currency: "KRW",
  sourceName: "가상장터",
  checkedDate: TODAY,
  productIdentifier: item.identifier,
  condition: item.condition,
  bundleType: "SINGLE",
  componentsMatch: "UNKNOWN",
  quoteValidUntil: null,
  includedInComparison: true,
  ...over,
});
const scenario = (over: Partial<CheckupScenario> = {}): CheckupScenario => ({
  method: "BUYBACK",
  saleAmount: 7000,
  basisPriceRecordId: null,
  basisPriceType: null,
  ...over,
});

describe("자료 점검", () => {
  it("최근에 확인한 자료만 있으면 알릴 것이 없다", () => {
    expect(checkupItem({ item, prices: [price()], scenarios: [scenario()] }, TODAY)).toEqual([]);
  });

  it("견적은 유효기간이 지났는지와 며칠 남았는지를 날짜로만 알려 준다", () => {
    const f = checkupItem(
      {
        item,
        prices: [
          price({ id: 1, priceType: "BUYBACK_QUOTE", amountMinor: 7000, quoteValidUntil: "2026-11-10" }),
          price({ id: 2, priceType: "BUYBACK_QUOTE", amountMinor: 8000, quoteValidUntil: "2026-11-14" }),
          price({ id: 3, priceType: "BUYBACK_QUOTE", amountMinor: 9000, quoteValidUntil: "2026-11-20" }),
          price({ id: 4, priceType: "BUYBACK_QUOTE", quoteValidUntil: null }), // 유효기간 기록 없음 → 알릴 날짜가 없다
          price({ id: 5, priceType: "ASKING", quoteValidUntil: "2026-01-01" }), // 견적이 아니면 만료 개념이 없다
        ],
        scenarios: [],
      },
      TODAY,
    );
    expect(f).toEqual([
      { kind: "QUOTE_EXPIRED", priceId: 1, sourceName: "가상장터", amountMinor: 7000, currency: "KRW", validUntil: "2026-11-10", daysAgo: 4 },
      { kind: "QUOTE_VALID", priceId: 2, sourceName: "가상장터", amountMinor: 8000, currency: "KRW", validUntil: "2026-11-14", daysLeft: 0 },
      { kind: "QUOTE_VALID", priceId: 3, sourceName: "가상장터", amountMinor: 9000, currency: "KRW", validUntil: "2026-11-20", daysLeft: 6 },
    ]);
  });

  it(`확인한 지 ${OLD_DATA_DAYS}일을 넘은 자료 중 전체 기간 비교에 포함되는 것만 오래된 순으로 보여 준다`, () => {
    const f = checkupItem(
      {
        item,
        prices: [
          price({ id: 1, checkedDate: "2026-08-16" }), // 90일 전 → 아직 아님
          price({ id: 2, checkedDate: "2026-08-15" }), // 91일 전
          price({ id: 4, checkedDate: "2026-05-01", productIdentifier: null, condition: null }), // 식별·상태 미확인 자료도 포함
          price({ id: 3, checkedDate: "2026-05-01", priceType: "SOLD_LISTING", amountMinor: 9500, sourceName: "다른 장터" }), // 180일 밖에서도 포함
          price({ id: 5, checkedDate: "2025-01-01", includedInComparison: false }),
          price({ id: 6, checkedDate: "2025-01-01", currency: "USD" }),
          price({ id: 7, checkedDate: "2025-01-01", productIdentifier: "HEG-001" }),
          price({ id: 8, checkedDate: "2025-01-01", condition: "POOR" }),
          price({ id: 9, checkedDate: "2025-01-01", bundleType: "BUNDLE" }),
          price({ id: 10, checkedDate: "2025-01-01", componentsMatch: "NO" }),
          price({ id: 11, checkedDate: "2025-01-01", priceType: "BUYBACK_QUOTE", quoteValidUntil: "2025-02-01" }),
        ],
        scenarios: [],
      },
      TODAY,
    );
    expect(f).toEqual([
      expect.objectContaining({ kind: "QUOTE_EXPIRED", priceId: 11 }),
      {
        kind: "OLD_DATA",
        records: [
          { id: 3, priceType: "SOLD_LISTING", amountMinor: 9500, currency: "KRW", sourceName: "다른 장터", checkedDate: "2026-05-01" },
          { id: 4, priceType: "ASKING", amountMinor: 10000, currency: "KRW", sourceName: "가상장터", checkedDate: "2026-05-01" },
          { id: 2, priceType: "ASKING", amountMinor: 10000, currency: "KRW", sourceName: "가상장터", checkedDate: "2026-08-15" },
        ],
      },
    ]);
  });

  it("기준 자료가 지워지거나 금액이 바뀌거나 만료된 계산을 알려 준다", () => {
    const prices = [price({ id: 9, priceType: "BUYBACK_QUOTE", amountMinor: 6500, quoteValidUntil: "2026-11-01" })];
    const f = checkupItem(
      {
        item,
        prices,
        scenarios: [
          scenario({ method: "BUYBACK", saleAmount: 7000, basisPriceRecordId: 9, basisPriceType: "BUYBACK_QUOTE" }),
          scenario({ method: "DIRECT", saleAmount: 15000, basisPriceRecordId: null, basisPriceType: "ASKING" }),
        ],
      },
      TODAY,
    );
    expect(f.filter((x) => x.kind === "BASIS_ISSUE")).toEqual([
      { kind: "BASIS_ISSUE", method: "BUYBACK", channel: "", issues: ["BASIS_AMOUNT_CHANGED", "BASIS_EXPIRED"] },
      { kind: "BASIS_ISSUE", method: "DIRECT", channel: "", issues: ["BASIS_DELETED"] },
    ]);
  });

  it("유효기간이 남은 견적만 있으면 '확인 필요'가 아니고, 건수는 종류별로 센다", () => {
    const valid = checkupItem({ item, prices: [price({ priceType: "BUYBACK_QUOTE", quoteValidUntil: "2026-12-01" })], scenarios: [] }, TODAY);
    expect(needsAttention(valid)).toBe(false);
    const old = checkupItem({ item, prices: [price({ id: 1, checkedDate: "2026-01-01" }), price({ id: 2, checkedDate: "2026-02-01" })], scenarios: [] }, TODAY);
    expect(needsAttention(old)).toBe(true);
    expect(countFindings([valid, old])).toEqual({ QUOTE_EXPIRED: 0, QUOTE_VALID: 1, OLD_DATA: 2, BASIS_ISSUE: 0, OPEN_OFFERS: 0, POSTED_BELOW_BREAK_EVEN: 0 });
  });

  it("외화 견적은 통화를 함께 알려 준다(원화로 바꿔 보이지 않게)", () => {
    const f = checkupItem({ item, prices: [price({ priceType: "BUYBACK_QUOTE", amountMinor: 5000, currency: "USD", quoteValidUntil: "2026-11-01" })], scenarios: [] }, TODAY);
    expect(f[0]).toMatchObject({ kind: "QUOTE_EXPIRED", amountMinor: 5000, currency: "USD" });
  });
  it("금액을 평가하는 내용은 없다", () => {
    const f = checkupItem({ item, prices: [price({ checkedDate: "2026-01-01" })], scenarios: [] }, TODAY);
    expect(JSON.stringify(f)).not.toMatch(/cheap|expensive|싸|비싸|recommend/i);
  });

  it("답하지 않은 제안이 있으면 건수와 가장 오래된 날짜를 알려 준다(답한 제안은 세지 않는다)", () => {
    const f = checkupItem(
      {
        item,
        prices: [],
        scenarios: [],
        offers: [
          { status: "OPEN", receivedDate: "2026-11-05" },
          { status: "DECLINED", receivedDate: "2026-11-01" },
          { status: "OPEN", receivedDate: "2026-11-09" },
        ],
      },
      "2026-11-11",
    );
    expect(f).toEqual([{ kind: "OPEN_OFFERS", count: 2, oldestReceivedDate: "2026-11-05", oldestDays: 6 }]);
    expect(needsAttention(f)).toBe(true);
    expect(countFindings([f]).OPEN_OFFERS).toBe(2);
    expect(checkupItem({ item, prices: [], scenarios: [], offers: [{ status: "ACCEPTED", receivedDate: "2026-11-05" }] }, "2026-11-11")).toEqual([]);
  });
});

describe("올린 가격이 손익분기보다 낮음", () => {
  // 업체: 견적 15,000원, 비용 0 → 업체 실수령 15,000원. 개인: 수수료 0, 배송비 3,000원 → 손익분기 18,000원.
  const costs = { feeMode: "AMOUNT" as const, feeAmount: 0, feeRateBp: null, shipping: 0, packing: 0, transport: 0 };
  const quote = price({ id: 7, priceType: "BUYBACK_QUOTE", amountMinor: 15000 });
  const buyback = scenario({ method: "BUYBACK", saleAmount: 15000, basisPriceRecordId: 7, basisPriceType: "BUYBACK_QUOTE", ...costs });
  const direct = scenario({ method: "DIRECT", saleAmount: 24000, ...costs, shipping: 3000 });
  const posted = (amount: number, id = 1, postedDate = "2026-11-10") => ({ id, postedDate, amount });

  it("올린 판매처의 비용으로 견주며 다른 판매처의 기준 비용을 적용하지 않는다", () => {
    // Given: 택배 판매가 기준이지만 직거래에는 배송비가 없다.
    const scenarios = [buyback, { ...direct, channel: "택배 장터", isPrimary: true }, { ...direct, channel: "직거래 장터", shipping: 0 }];
    // When: 직거래 손익분기 15,000원보다 높은 금액으로 올린다.
    const findings = checkupItem({ item, prices: [quote], scenarios, posted: [{ ...posted(17000), channel: "직거래 장터" }] }, TODAY);
    // Then: 택배 손익분기 18,000원을 적용한 잘못된 경고가 없다.
    expect(findings.filter((f) => f.kind === "POSTED_BELOW_BREAK_EVEN")).toEqual([]);
  });

  it("올린 판매처 비용이 기준 계산보다 높으면 해당 판매처 손익분기로 알린다", () => {
    const scenarios = [buyback, { ...direct, channel: "직거래", shipping: 0, isPrimary: true }, { ...direct, channel: "Market A", shipping: 3000 }];
    const findings = checkupItem({ item, prices: [quote], scenarios, posted: [{ ...posted(17000), channel: "market   a" }] }, TODAY);
    expect(findings).toContainEqual({ kind: "POSTED_BELOW_BREAK_EVEN", posted: 17000, breakEven: 18000, channel: "market   a", postedDate: "2026-11-10", postedId: 1 });
  });

  it("올린 판매처의 계산이 없으면 다른 판매처의 비용으로 경고하지 않는다", () => {
    const scenarios = [buyback, { ...direct, channel: "택배 장터" }];
    const findings = checkupItem({ item, prices: [quote], scenarios, posted: [{ ...posted(17000), channel: "직거래 장터" }] }, TODAY);
    expect(findings.filter((f) => f.kind === "POSTED_BELOW_BREAK_EVEN")).toEqual([]);
  });

  it("표기가 비슷한 계산이 여러 개면 입력한 이름과 정확히 같은 계산을 먼저 쓴다", () => {
    const scenarios = [buyback, { ...direct, channel: "Market A", isPrimary: true }, { ...direct, channel: "MARKET  A", shipping: 0 }];
    expect(breakEvenFor(scenarios, [quote], TODAY, "MARKET  A")).toBe(15000);
  });

  it("분해형으로 입력한 판매처 이름에도 해당 배송비를 적용한다", () => {
    const scenarios = [buyback, { ...direct, channel: "택배 장터" }, { ...direct, channel: "직거래", shipping: 0, isPrimary: true }];
    expect(breakEvenFor(scenarios, [quote], TODAY, "택배 장터".normalize("NFD"))).toBe(18000);
  });

  it("판매처 이름 없는 기준 계산은 공통 비용으로 쓴다", () => {
    expect(breakEvenFor([buyback, direct], [quote], TODAY, "직거래 장터")).toBe(18000);
  });

  it.each([
    [{ ...direct, channel: "market a" }, { ...direct, channel: "Market A" }],
    [{ ...direct, channel: "market a", shipping: null }],
  ])("판매처 계산이 모호하거나 비용을 모르면 다른 계산으로 대체하지 않는다: %j", (...matches) => {
    const scenarios = [buyback, { ...direct, channel: "", isPrimary: true }, ...matches];
    expect(breakEvenFor(scenarios, [quote], TODAY, "MARKET A")).toBeNull();
  });

  it("물건 화면과 같은 규칙으로 손익분기를 구한다", () => {
    expect(breakEvenFor([buyback, direct], [quote], TODAY)).toBe(18000);
    // 개인 판매 비용을 모르면(배송비 빈칸) 구하지 않는다
    expect(breakEvenFor([buyback, { ...direct, shipping: null }], [quote], TODAY)).toBeNull();
    // 업체 계산의 기준 자료에 문제가 있으면(금액이 바뀜) 구하지 않는다
    expect(breakEvenFor([buyback, direct], [{ ...quote, amountMinor: 16000 }], TODAY)).toBeNull();
    // 한쪽 계산이 없거나 비용 칸 자체가 없으면(옛 점검 입력) 구하지 않는다
    expect(breakEvenFor([direct], [quote], TODAY)).toBeNull();
    expect(breakEvenFor([scenario({ method: "BUYBACK" }), scenario({ method: "DIRECT" })], [], TODAY)).toBeNull();
  });

  it("다른 판매처를 새로 기록해도 각 판매처의 마지막 가격을 점검한다", () => {
    const scenarios = [buyback, { ...direct, channel: "택배 장터", isPrimary: true }, { ...direct, channel: "직거래", shipping: 0 }];
    const rows = [
      { ...posted(17000, 1, "2026-11-01"), channel: "택배 장터" },
      { ...posted(14000, 2, "2026-11-02"), channel: "직거래" },
      { ...posted(19000, 3, "2026-11-03"), channel: "계산 없는 장터" },
    ];
    const findings = checkupItem({ item, prices: [quote], scenarios, posted: rows }, TODAY);
    expect(findings.filter(f => f.kind === "POSTED_BELOW_BREAK_EVEN")).toHaveLength(2);
    expect(countFindings([findings]).POSTED_BELOW_BREAK_EVEN).toBe(2);
    const raised = [...rows, { ...posted(18000, 4, "2026-11-01"), channel: "택배 장터".normalize("NFD") }];
    expect(checkupItem({ item, prices: [quote], scenarios, posted: raised.reverse() }, TODAY)
      .filter(f => f.kind === "POSTED_BELOW_BREAK_EVEN")).toEqual([
      { kind: "POSTED_BELOW_BREAK_EVEN", posted: 14000, breakEven: 15000, channel: "직거래", postedDate: "2026-11-02", postedId: 2 },
    ]);
  });

  it("지금(가장 최근) 올린 가격이 손익분기보다 낮을 때만 알린다", () => {
    const below = checkupItem({ item, prices: [quote], scenarios: [buyback, direct], posted: [posted(24000, 1, "2026-11-01"), posted(17000, 2)] }, TODAY);
    expect(below).toContainEqual({ kind: "POSTED_BELOW_BREAK_EVEN", posted: 17000, breakEven: 18000, channel: "", postedDate: "2026-11-10", postedId: 2 });
    expect(needsAttention(below)).toBe(true);
    expect(countFindings([below]).POSTED_BELOW_BREAK_EVEN).toBe(1);
    // 같거나 높으면 알리지 않는다(처음에 낮았다가 올린 경우 포함)
    for (const list of [[posted(18000)], [posted(17000, 1, "2026-11-01"), posted(19000, 2)]]) {
      expect(checkupItem({ item, prices: [quote], scenarios: [buyback, direct], posted: list }, TODAY).some((f) => f.kind === "POSTED_BELOW_BREAK_EVEN")).toBe(false);
    }
    // 올린 가격이 없거나 손익분기를 구할 수 없으면 알리지 않는다
    expect(checkupItem({ item, prices: [quote], scenarios: [buyback, direct] }, TODAY).some((f) => f.kind === "POSTED_BELOW_BREAK_EVEN")).toBe(false);
    expect(checkupItem({ item, prices: [quote], scenarios: [buyback, { ...direct, shipping: null }], posted: [posted(100)] }, TODAY).some((f) => f.kind === "POSTED_BELOW_BREAK_EVEN")).toBe(false);
  });
});
