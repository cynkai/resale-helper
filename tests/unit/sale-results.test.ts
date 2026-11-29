import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  createItem,
  deleteSaleResult,
  getItem,
  getSaleResult,
  listCheckupSources,
  listSaleReviews,
  listTriageCandidates,
  restoreItem,
  saleResultRevision,
  trashItem,
  upsertSaleResult,
} from "@/lib/db/repo";
import { saleResults } from "@/lib/db/schema";
import { validateItemInput } from "@/lib/domain/item-input";

const resultInput = { channel: "직거래", soldDate: "2026-11-27", amount: 15000, costTotal: 0, minutesSpent: null, memo: null };
let conn: ReturnType<typeof openDb>;

beforeEach(() => { conn = openDb(":memory:"); });
afterEach(() => { conn.close(); });

function newItem() {
  const res = validateItemInput({ name: "게임기", category: "CONSOLE", condition: "GOOD", status: "LISTED" });
  if (!res.ok) throw new Error("물건 입력이 올바르지 않습니다.");
  return createItem(conn.db, false, res.value);
}

describe("판매 결과 저장과 취소", () => {
  it("이미 바뀐 결과는 저장하거나 지우지 않고, 지운 결과를 이전 편집으로 되살리지 않는다", () => {
    const { db } = conn;
    const id = newItem();
    const empty = saleResultRevision(undefined);
    const saved = upsertSaleResult(db, false, id, resultInput, empty);
    const first = getSaleResult(db, id)!;
    const firstRevision = saleResultRevision(first);
    expect(saved).toEqual({ ok: true, revision: firstRevision });
    expect(upsertSaleResult(db, false, id, { ...resultInput, amount: 19000 }, empty)).toEqual({ ok: false, reason: "RESULT_CHANGED" });

    // 기록 ID와 수정 시각이 같아도 다른 화면에서 바꾼 내용은 알아챈다.
    db.update(saleResults).set({ amount: 17000 }).where(eq(saleResults.id, first.id)).run();
    expect(getSaleResult(db, id)).toMatchObject({ id: first.id, amount: 17000, updatedAt: first.updatedAt });
    expect(upsertSaleResult(db, false, id, resultInput, firstRevision)).toEqual({ ok: false, reason: "RESULT_CHANGED" });
    expect(deleteSaleResult(db, false, id, firstRevision, "LISTED")).toEqual({ ok: false, reason: "RESULT_CHANGED" });
    expect(getItem(db, false, id)?.status).toBe("SOLD");

    const edited = upsertSaleResult(db, false, id, { ...resultInput, amount: 18000 }, saleResultRevision(getSaleResult(db, id)));
    const lastRevision = saleResultRevision(getSaleResult(db, id));
    expect(edited).toEqual({ ok: true, revision: lastRevision });
    expect(getSaleResult(db, id)).toMatchObject({ id: first.id, amount: 18000 });
    expect(deleteSaleResult(db, false, id, lastRevision, "LISTED")).toEqual({ ok: true });
    expect(upsertSaleResult(db, false, id, resultInput, lastRevision)).toEqual({ ok: false, reason: "RESULT_CHANGED" });
    expect(getSaleResult(db, id)).toBeUndefined();
    expect(getItem(db, false, id)?.status).toBe("LISTED");
  });

  it("물건이 휴지통에 있거나 다른 모드면 그 결과를 저장하거나 지우지 않는다", () => {
    const { db } = conn;
    const id = newItem();
    const empty = saleResultRevision(undefined);
    expect(upsertSaleResult(db, true, id, resultInput, empty)).toEqual({ ok: false, reason: "ITEM_MISSING" });
    expect(getSaleResult(db, id)).toBeUndefined();
    upsertSaleResult(db, false, id, resultInput, empty);
    const revision = saleResultRevision(getSaleResult(db, id));
    expect(deleteSaleResult(db, true, id, revision, "OWNED")).toEqual({ ok: false, reason: "ITEM_MISSING" });
    trashItem(db, false, id);
    expect(upsertSaleResult(db, false, id, { ...resultInput, amount: 20000 }, revision)).toEqual({ ok: false, reason: "ITEM_MISSING" });
    expect(deleteSaleResult(db, false, id, revision, "OWNED")).toEqual({ ok: false, reason: "ITEM_MISSING" });
    restoreItem(db, false, id);
    expect(getItem(db, false, id)?.status).toBe("SOLD");
    expect(getSaleResult(db, id)?.amount).toBe(15000);
  });

  it.each(["SOLD", "OWNED", "LISTED"] as const)("선택한 상태 %s로 돌아간 뒤 관련 화면에 반영된다", (status) => {
    const { db } = conn;
    const id = newItem();
    upsertSaleResult(db, false, id, resultInput, saleResultRevision(undefined));
    expect(listSaleReviews(db, false).map((r) => r.item.id)).toEqual([id]);
    expect(deleteSaleResult(db, false, id, saleResultRevision(getSaleResult(db, id)), status)).toEqual({ ok: true });
    expect(listSaleReviews(db, false)).toHaveLength(0);
    expect(getItem(db, false, id)?.status).toBe(status);
    expect(listTriageCandidates(db, false).map((row) => row.item.id)).toEqual(status === "SOLD" ? [] : [id]);
    expect(listCheckupSources(db, false).map((row) => row.item.id)).toEqual(status === "SOLD" ? [] : [id]);
  });

  it("상태 변경 실패 시 판매 결과 삭제도 되돌린다", () => {
    const { db, sqlite } = conn;
    const id = newItem();
    upsertSaleResult(db, false, id, resultInput, saleResultRevision(undefined));
    const revision = saleResultRevision(getSaleResult(db, id));
    sqlite.exec("create trigger fail_result_removal before update of status on items begin select raise(abort, '상태 변경 실패'); end");
    expect(() => deleteSaleResult(db, false, id, revision, "LISTED")).toThrow("상태 변경 실패");
    expect(getItem(db, false, id)?.status).toBe("SOLD");
    expect(saleResultRevision(getSaleResult(db, id))).toBe(revision);
  });
});
