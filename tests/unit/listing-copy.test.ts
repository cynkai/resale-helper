import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { checkListingCopy } from "@/lib/db/listing-copy";
import { createItem, deleteTemplate, getItem, insertPrice, saveTemplate, trashItem, updatePrice, upsertScenario } from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";
import { buildListingDraft, listingCopyText } from "@/lib/domain/listing";
import { validatePriceInput } from "@/lib/domain/price-input";

const TODAY = "2026-11-14";
let conn: ReturnType<typeof openDb>;
beforeEach(() => { conn = openDb(":memory:"); });
afterEach(() => { conn.close(); });

function itemFixture() {
  const parsed = validateItemInput({
    name: "공개용 게임기", category: "CONSOLE", condition: "GOOD", memo: "공개하지 않을 내 메모", purchaseAmount: "32000",
  }, TODAY);
  if (!parsed.ok) throw new Error("잘못된 물건 입력");
  return getItem(conn.db, false, createItem(conn.db, false, parsed.value))!;
}

function priceFixture(amount: string) {
  const parsed = validatePriceInput({ priceType: "ASKING", amount, sourceName: "장터", checkedDate: TODAY }, { route: "MANUAL", today: TODAY });
  if (!parsed.ok) throw new Error("잘못된 가격 입력");
  return parsed.value;
}

describe("판매글 복사 확인", () => {
  it("기준 가격이 바뀐 탭에서 예전 금액의 본문·한 줄 복사를 거부하고 현재 문구만 돌려준다", () => {
    const { db } = conn;
    const item = itemFixture();
    const saved = insertPrice(db, item, priceFixture("12000"), "MANUAL");
    if (!saved.ok) throw new Error("가격 저장 실패");
    upsertScenario(db, item.id, "DIRECT", {
      saleAmount: 12000, basisPriceRecordId: saved.id, basisPriceType: "ASKING",
      feeMode: "AMOUNT", feeAmount: null, feeRateBp: null, shipping: null, packing: null, transport: null, expectedMinutes: null, memo: null,
    });
    const oldDraft = buildListingDraft(item, 12000);
    expect(checkListingCopy(db, false, item.id, "full", listingCopyText(oldDraft, "full"), TODAY)).toMatchObject({ kind: "current" });

    updatePrice(db, item, saved.id, priceFixture("18000"));
    const freshDraft = buildListingDraft(item, null);
    for (const kind of ["full", "compact"] as const) {
      expect(checkListingCopy(db, false, item.id, kind, listingCopyText(oldDraft, kind), TODAY)).toEqual({ kind: "changed" });
      const text = listingCopyText(freshDraft, kind);
      const checked = checkListingCopy(db, false, item.id, kind, text, TODAY);
      expect(checked).toEqual({ kind: "current", text });
      expect(text).not.toMatch(/12,000|18,000|32,000|공개하지 않을 내 메모/);
    }
    expect(checkListingCopy(db, false, item.id, "title", oldDraft.title, TODAY)).toEqual({ kind: "current", text: "공개용 게임기" });
  });

  it("최신 템플릿 문구와 일치할 때만 복사하고 다른 모드나 휴지통의 항목은 확인하지 않는다", () => {
    const { db } = conn;
    const item = itemFixture();
    const name = "내 판매글";
    const saved = saveTemplate(db, false, null, { name, body: "{이름} 팝니다." });
    if (!saved.ok) throw new Error("템플릿 저장 실패");
    const oldText = "공개용 게임기 팝니다.";
    expect(checkListingCopy(db, false, item.id, saved.id, oldText, TODAY)).toEqual({ kind: "current", text: oldText });
    expect(checkListingCopy(db, true, item.id, saved.id, oldText, TODAY)).toEqual({ kind: "unavailable" });

    saveTemplate(db, false, saved.id, { name, body: "{구성품}" });
    expect(checkListingCopy(db, false, item.id, saved.id, oldText, TODAY)).toEqual({ kind: "changed" });
    expect(checkListingCopy(db, false, item.id, saved.id, "", TODAY)).toEqual({ kind: "unavailable" });
    deleteTemplate(db, false, saved.id);
    expect(checkListingCopy(db, false, item.id, saved.id, oldText, TODAY)).toEqual({ kind: "unavailable" });
    trashItem(db, false, item.id);
    expect(checkListingCopy(db, false, item.id, "title", "공개용 게임기", TODAY)).toEqual({ kind: "unavailable" });
  });
});
