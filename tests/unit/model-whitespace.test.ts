import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { items } from "@/lib/db/schema";
import { getItem, listImportTargets, listItems, listPastSalesForSameIdentifier, listSameIdentifierItems, upsertSaleResult } from "@/lib/db/repo";

let connection: ReturnType<typeof openDb>;
beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => { connection.close(); });

it.each(Array.from(" \t\n\r\f\v\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"))("붙여 넣은 모델 코드의 공백 %j를 검색·보유 물건·판매 이력에서 같은 표기로 찾는다", (space) => {
  const { db } = connection;
  const add = (name: string, identifier: string, isDemo = false) => db.insert(items).values({
    name, category: "CONSOLE", condition: "GOOD", identifier, isDemo,
  }).returning({ id: items.id }).get().id;
  const original = add("지금 물건", "HAC-001");
  const copied = add("같은 모델", `hac${space}001`);
  const sold = add("이전 판매", `HAC${space}001`);
  const sibling = add("동일 모델 입력", "HAC_001");
  add("다른 개정판", "HAC-001(-01)");
  add("다른 모드", `HAC${space}001`, true);
  upsertSaleResult(db, false, sold, { channel: "직거래", soldDate: "2026-11-01", amount: 18000, costTotal: 0, minutesSpent: 0, memo: null });

  for (const query of ["HAC001", `ha${space}c001`]) {
    expect(listItems(db, false, { q: query }).map(row => row.item.id).sort()).toEqual([original, copied, sold, sibling]);
    expect(listImportTargets(db, query).map(row => row.id).sort()).toEqual([original, copied, sold, sibling]);
  }
  for (const id of [original, copied]) {
    const item = getItem(db, false, id);
    if (!item) throw new Error("fixture missing");
    expect(listSameIdentifierItems(db, false, item).map(row => row.id).sort()).toEqual([original, copied, sibling].filter(value => value !== id));
    expect(listPastSalesForSameIdentifier(db, false, item).map(row => row.itemId)).toEqual([sold]);
  }
  expect(getItem(db, false, copied)?.identifier).toBe(`hac${space}001`);
  expect(listItems(db, false, { q: `ha${space}c00` })).toEqual([]);
});

it("ASCII 이외의 문자를 대문자로 바꾸어 다른 모델과 합치지 않는다", () => {
  const { db } = connection;
  for (const identifier of ["I-001", "ı-001", "S-001", "ſ-001", "SS-001", "ß-001"]) {
    db.insert(items).values({ name: identifier, category: "CONSOLE", condition: "GOOD", identifier, isDemo: false }).run();
  }
  for (const [query, identifier] of [["i_001", "I-001"], ["s_001", "S-001"], ["ss_001", "SS-001"]]) {
    expect(listItems(db, false, { q: query }).map(row => row.item.identifier)).toEqual([identifier]);
  }
  for (const query of ["ı_001", "ſ_001", "ß_001", "i\u200b001"]) {
    expect(listItems(db, false, { q: query })).toEqual([]);
  }
});

it("보유 물건과 과거 판매는 같은 한글 모델의 표기를 양방향으로 맞추고 개정 번호를 구분한다", () => {
  const { db } = connection;
  const item = (name: string, identifier: string) => db.insert(items).values({
    name, category: "ELECTRONICS", condition: "GOOD", identifier,
  }).returning().get();
  const composed = item("첫 기기", "한정판-A");
  const decomposed = item("두 번째 기기", "한정판-a".normalize("NFD"));
  const sold = item("판매한 기기", "한정판_a".normalize("NFD"));
  item("개정판", "한정판-A2");
  upsertSaleResult(db, false, sold.id, { channel: "직거래", soldDate: "2026-01-08", amount: 18000, costTotal: null, minutesSpent: null, memo: null });

  for (const [current, other] of [[composed, decomposed], [decomposed, composed]] as const) {
    expect(listSameIdentifierItems(db, false, current).map(row => row.id)).toEqual([other.id]);
    expect(listPastSalesForSameIdentifier(db, false, current).map(row => row.itemId)).toEqual([sold.id]);
  }
});
