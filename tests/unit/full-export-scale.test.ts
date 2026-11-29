import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { listFullExportSources } from "@/lib/db/repo";
import { buildFullExport } from "@/lib/domain/full-export";

let dir: string;
let connection: ReturnType<typeof openDb>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "resale-export-scale-"));
  connection = openDb(path.join(dir, "export.db"));
  connection.sqlite.exec(`
    INSERT INTO items (id, is_demo, category, name, condition, deleted_at) VALUES
      (1, 0, 'CONSOLE', 'real-first', 'GOOD', NULL),
      (2, 0, 'CONSOLE', 'real-second', 'GOOD', NULL),
      (3, 0, 'CONSOLE', 'real-trash', 'GOOD', '2026-11-30'),
      (4, 1, 'CONSOLE', 'demo-first', 'GOOD', NULL),
      (5, 1, 'CONSOLE', 'demo-second', 'GOOD', NULL),
      (6, 1, 'CONSOLE', 'demo-trash', 'GOOD', '2026-11-30');
    INSERT INTO price_records (id, item_id, is_demo, price_type, amount_minor, source_name, checked_date, input_route)
      SELECT id, id, is_demo, 'ASKING', id, name, '2026-11-30', 'MANUAL' FROM items;
    INSERT INTO price_records (item_id, is_demo, price_type, amount_minor, source_name, checked_date, input_route, deleted_at)
      SELECT id, is_demo, 'ASKING', 999, name, '2026-11-30', 'MANUAL', '2026-11-30' FROM items;
    INSERT INTO price_history (price_record_id, price_type, amount_minor, currency, checked_date)
      SELECT id, price_type, amount_minor, currency, checked_date FROM price_records;
    INSERT INTO cost_scenarios (item_id, method, sale_amount) SELECT id, 'DIRECT', id FROM items;
    INSERT INTO sale_results (item_id, channel, sold_date, amount) SELECT id, name, '2026-11-30', id FROM items;
    INSERT INTO offers (item_id, received_date, amount) SELECT id, '2026-11-30', id FROM items;
    INSERT INTO posted_prices (item_id, posted_date, amount) SELECT id, '2026-11-30', id FROM items;
  `);
});

afterEach(() => {
  connection.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("exports a library larger than SQLite's parameter limit without losing its last item", () => {
  // Given: 32,769 live items, exceeding the bundled SQLite limit of 32,766 variables.
  connection.sqlite.exec(`
    WITH RECURSIVE n(id) AS (VALUES(7) UNION ALL SELECT id + 1 FROM n WHERE id < 32773)
    INSERT INTO items (id, category, name, condition) SELECT id, 'CONSOLE', 'item-' || id, 'GOOD' FROM n;
    INSERT INTO offers (item_id, received_date, amount) VALUES (32773, '2026-11-30', 32773);
  `);

  // When: the same source query used by the JSON download reads the entire library.
  const exported = buildFullExport({ demo: false, exportedDate: "2026-11-30", sources: listFullExportSources(connection.db, false) });

  // Then: both the first and final records, including child data, remain exportable.
  expect(exported.itemCount).toBe(32769);
  expect(exported.items[0]).toMatchObject({ id: 1, prices: [{ amount: 1 }] });
  expect(exported.items.at(-1)).toMatchObject({ id: 32773, offers: [{ amount: 32773 }] });
});

it.each([false, true])("keeps every child with its live parent in demo=%s mode", (demo) => {
  // Given: both modes have two live items and one trashed item, each with every child kind.
  const ids = demo ? [4, 5] : [1, 2];

  // When: the selected mode is exported.
  const exported = buildFullExport({ demo, exportedDate: "2026-11-30", sources: listFullExportSources(connection.db, demo) });

  // Then: no other mode or trash leaks, and each child still belongs to the correct item.
  expect(exported.items.map((item) => item.id)).toEqual(ids);
  for (const item of exported.items) {
    expect(item.prices).toHaveLength(1);
    expect(item.prices[0]).toMatchObject({ amount: item.id, previousValues: [{ amount: item.id }] });
    expect(item.scenarios).toHaveLength(1);
    expect(item.scenarios[0]).toMatchObject({ saleAmount: item.id });
    expect(item.saleResult).toMatchObject({ amount: item.id });
    expect(item.offers).toHaveLength(1);
    expect(item.offers[0]).toMatchObject({ amount: item.id });
    expect(item.postedPrices).toHaveLength(1);
    expect(item.postedPrices[0]).toMatchObject({ amount: item.id });
  }
});
