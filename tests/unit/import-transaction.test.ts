import { describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { listPrices } from "@/lib/db/repo";
import { items } from "@/lib/db/schema";
import { importRecords } from "@/lib/import/records";

const today = "2026-11-29";
const priceRow = (externalId: string) => ({
  price_type: "ASKING", amount: 1300, source_name: "테스트 마켓",
  checked_date: today, external_id: externalId,
});

describe("가격 자료 가져오기 저장 실패", () => {
  it("두 번째 유효 행을 저장하다 DB 오류가 나면 첫 행도 커밋하지 않는다", () => {
    const { db, sqlite, close } = openDb(":memory:");
    try {
      const item = db.insert(items).values({ category: "CONSOLE", name: "가상 물건", condition: "GOOD" }).returning().get();
      const request = { itemId: item.id, records: [priceRow("one"), priceRow("two")] };
      sqlite.exec(`
        CREATE TEMP TRIGGER fail_second_price BEFORE INSERT ON price_records
        WHEN NEW.external_id = 'two'
        BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END;
      `);

      expect(() => importRecords(db, request, "EXTERNAL", today)).toThrow("fixture storage failure");
      expect(listPrices(db, item.id)).toHaveLength(0);

      sqlite.exec("DROP TRIGGER fail_second_price");
      expect(importRecords(db, request, "EXTERNAL", today)).toMatchObject({ ok: true, imported: 2, rejected: 0 });
    } finally {
      close();
    }
  });
});
