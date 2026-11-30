import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { listCheckupSources, listTriageCandidates } from "@/lib/db/repo";

let conn: ReturnType<typeof openDb>;
beforeEach(() => { conn = openDb(":memory:"); });
afterEach(() => { conn.close(); });

function manyUnsoldItems() {
  conn.sqlite.exec(`
    WITH RECURSIVE n(id) AS (VALUES(1) UNION ALL SELECT id + 1 FROM n WHERE id < 32769)
    INSERT INTO items (id, category, name, condition) SELECT id, 'BOOK', 'item-' || id, 'GOOD' FROM n;
    INSERT INTO price_records (id, item_id, price_type, amount_minor, source_name, checked_date, input_route)
      VALUES (1, 32769, 'ASKING', 9000, '장터', '2026-11-25', 'MANUAL');
    INSERT INTO cost_scenarios (item_id, method, sale_amount, basis_price_record_id) VALUES (32769, 'DIRECT', 9000, 1);
    INSERT INTO offers (item_id, received_date, amount) VALUES (32769, '2026-11-25', 8500);
    INSERT INTO posted_prices (item_id, posted_date, amount) VALUES (32769, '2026-11-25', 9000);
  `);
}

it("전체 배분 대상이 SQLite 변수 한도를 넘어도 마지막 물건의 계산과 기준 자료를 읽는다", () => {
  manyUnsoldItems();
  const rows = listTriageCandidates(conn.db, false);
  expect(rows).toHaveLength(32769);
  expect(rows[0]).toMatchObject({ item: { id: 1 }, scenarios: [], basisRecords: [] });
  expect(rows.at(-1)).toMatchObject({ item: { id: 32769 }, scenarios: [{ saleAmount: 9000 }], basisRecords: [{ id: 1 }] });
});

it("자료 점검 대상이 SQLite 변수 한도를 넘어도 가격·계산·제안과 올린 가격을 유지한다", () => {
  manyUnsoldItems();
  const rows = listCheckupSources(conn.db, false);
  expect(rows).toHaveLength(32769);
  expect(rows[0]).toMatchObject({ item: { id: 1 }, prices: [], scenarios: [], offers: [], posted: [] });
  expect(rows.at(-1)).toMatchObject({
    item: { id: 32769 }, prices: [{ amountMinor: 9000 }], scenarios: [{ saleAmount: 9000 }],
    offers: [{ amount: 8500 }], posted: [{ amount: 9000 }],
  });
});

it("여러 계산이 같은 가격을 기준으로 삼아도 기준 자료는 한 번만 담는다", () => {
  conn.sqlite.exec(`
    INSERT INTO items (id, category, name, condition) VALUES (1, 'BOOK', 'item', 'GOOD');
    INSERT INTO price_records (id, item_id, price_type, amount_minor, source_name, checked_date, input_route)
      VALUES (1, 1, 'ASKING', 5000, '장터', '2026-11-25', 'MANUAL'),
             (2, 1, 'ASKING', 9000, '참고', '2026-11-25', 'MANUAL');
    WITH RECURSIVE n(id) AS (VALUES(1) UNION ALL SELECT id + 1 FROM n WHERE id < 32769)
    INSERT INTO cost_scenarios (item_id, method, channel, sale_amount, basis_price_record_id)
      SELECT 1, 'DIRECT', 'channel-' || id, 5000, 1 FROM n;
  `);
  const [candidate] = listTriageCandidates(conn.db, false);
  expect(candidate?.scenarios).toHaveLength(32769);
  expect(candidate?.basisRecords.map((row) => row.id)).toEqual([1]);
});
