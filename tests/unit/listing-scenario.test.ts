import { describe, expect, it } from "vitest";
import { resolveListingPrice } from "@/lib/domain/listing";
import { listingScenario } from "@/lib/domain/scenario";

const sc = (id: number, method: "DIRECT" | "BUYBACK", channel = "", isPrimary = false) => ({ id, method, channel, isPrimary });

describe("판매글에 쓸 개인 판매 계산", () => {
  it("개인 판매 계산을 골랐으면 그것, 아니면 개인 판매의 기준 계산", () => {
    const list = [sc(1, "DIRECT", "택배"), sc(2, "DIRECT", "직거래", true), sc(3, "BUYBACK")];
    expect(listingScenario({ chosenMethod: "DIRECT", chosenChannel: "택배" }, list)?.id).toBe(1);
    // 업체 판매를 골랐거나 고르지 않았으면 개인 판매의 기준 계산
    expect(listingScenario({ chosenMethod: "BUYBACK", chosenChannel: "" }, list)?.id).toBe(2);
    expect(listingScenario({ chosenMethod: null }, list)?.id).toBe(2);
  });

  it("개인 판매 계산이 여러 개인데 기준이 없으면 고르지 않는다(앱이 대신 고르지 않음)", () => {
    const list = [sc(1, "DIRECT", "택배"), sc(2, "DIRECT", "직거래")];
    expect(listingScenario({ chosenMethod: null }, list)).toBeUndefined();
    expect(listingScenario({ chosenMethod: null }, [sc(5, "DIRECT")])?.id).toBe(5);
    expect(listingScenario({ chosenMethod: null }, [sc(3, "BUYBACK")])).toBeUndefined();
  });
});

describe("판매글 가격 확인", () => {
  const today = "2026-11-14";
  const item = { chosenMethod: "DIRECT", chosenChannel: "택배", chosenSaleAmount: 15000 };
  const chosen = { ...sc(1, "DIRECT", "택배"), saleAmount: 15000, basisPriceRecordId: 5, basisPriceType: "ASKING" as const };
  const primary = { ...sc(2, "DIRECT", "직거래", true), saleAmount: 24000, basisPriceRecordId: null, basisPriceType: null };
  const now = { amountMinor: 18000, currency: "KRW", priceType: "ASKING", quoteValidUntil: null } as const;

  it("선택한 계산을 지우면 다른 판매처의 금액을 공개용 가격에 넣지 않고 새 선택을 기다린다", () => {
    expect(listingScenario(item, [primary])).toBeUndefined();
    expect(resolveListingPrice(item, [primary], () => undefined, today)).toEqual({
      kind: "stale", amount: null, issues: ["CHOSEN_SCENARIO_MISSING"],
    });
    expect(resolveListingPrice(item, [], () => undefined, today)).toEqual({
      kind: "stale", amount: null, issues: ["CHOSEN_SCENARIO_MISSING"],
    });
    expect(resolveListingPrice({ ...item, chosenChannel: primary.channel, chosenSaleAmount: 24000 }, [primary], () => undefined, today))
      .toEqual({ kind: "valid", amount: 24000, changedSinceChoice: false });
  });

  it("선택한 계산의 기준 가격이 바뀌면 저장된 금액이나 다른 계산의 금액으로 판매글을 채우지 않는다", () => {
    expect(resolveListingPrice(item, [primary, chosen], () => now, today)).toEqual({
      kind: "stale", amount: null, issues: ["BASIS_AMOUNT_CHANGED"],
    });
    expect(resolveListingPrice(item, [primary, { ...chosen, saleAmount: 18000 }], () => now, today)).toEqual({
      kind: "valid", amount: 18000, changedSinceChoice: true,
    });
  });

  it("휴지통에 있거나 완전히 삭제한 기준과 원화가 아닌 기준을 빼고 이유를 알려 준다", () => {
    for (const scenario of [chosen, { ...chosen, basisPriceRecordId: null }]) {
      expect(resolveListingPrice(item, [scenario], () => undefined, today)).toEqual({
        kind: "stale", amount: null, issues: ["BASIS_DELETED"],
      });
    }
    expect(resolveListingPrice(item, [chosen], () => ({ ...now, currency: "USD" }), today)).toEqual({
      kind: "stale", amount: null, issues: ["BASIS_NOT_KRW"],
    });
  });

  it("선택한 개인 판매 계산이 없으면 기준으로 정한 수동 금액을 쓰며 기준을 고르지 않았으면 비워 둔다", () => {
    const noChoice = { chosenMethod: null, chosenSaleAmount: null };
    const unused = () => { throw new Error("직접 입력한 금액은 가격 자료를 찾지 않습니다."); };
    expect(resolveListingPrice(noChoice, [chosen, primary], unused, today)).toEqual({
      kind: "valid", amount: 24000, changedSinceChoice: false,
    });
    expect(resolveListingPrice(noChoice, [chosen, { ...primary, isPrimary: false }], unused, today)).toEqual({ kind: "missing", amount: null });
  });
});
