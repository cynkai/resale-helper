import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, expect, it } from "vitest";
import { restoreBackup, validateBackup } from "@/lib/db/backup";
import { openDb } from "@/lib/db/client";
import { getItem, importPrices, listPricesForDedup } from "@/lib/db/repo";
import { planCsvImport } from "@/lib/domain/csv";
import { normalizeUrl } from "@/lib/domain/url";
import migrationJournal from "../../drizzle/meta/_journal.json";

let directory: string;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), "resale-port-upgrade-")); });
afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

function legacyFixture() {
  const migrationsFolder = path.join(directory, "migrations");
  fs.cpSync(path.resolve("drizzle"), migrationsFolder, { recursive: true });
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal: { entries: { idx: number }[] } = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  journal.entries = journal.entries.filter(({ idx }) => idx < 19);
  fs.writeFileSync(journalPath, JSON.stringify(journal));
  const file = path.join(directory, "legacy.db");
  const db = new Database(file);
  migrate(drizzle(db), { migrationsFolder });
  db.exec(`
    INSERT INTO items (id, is_demo, category, status, name, condition) VALUES
      (1, 0, 'CONSOLE', 'OWNED', '기존 게임기', 'GOOD'),
      (2, 1, 'BOOK', 'OWNED', '데모 책', 'FAIR');
    INSERT INTO price_records (id, item_id, is_demo, price_type, amount_minor, source_name, source_url, normalized_url, checked_date, input_route, deleted_at, memo) VALUES
      (1, 1, 0, 'ASKING', 10000, '장터', 'https://www.example.com:8443/p1/?utm_source=old', 'example.com/p1', '2026-11-24', 'MANUAL', NULL, '보존'),
      (2, 1, 0, 'ASKING', 20000, '장터', 'http://example.com:8080/p2', 'example.com/p2', '2026-11-24', 'CSV', '2026-11-25 00:00:00', '휴지통'),
      (3, 2, 1, 'ASKING', 30000, '장터', 'https://[::1]:8443/p3', '[::1]/p3', '2026-11-24', 'MANUAL', NULL, '데모'),
      (4, 1, 0, 'ASKING', 40000, '장터', 'https://example.com:443/p4', 'example.com/p4', '2026-11-24', 'MANUAL', NULL, '기본 포트'),
      (5, 1, 0, 'ASKING', 50000, '장터', 'not a URL', 'legacy/p5', '2026-11-24', 'MANUAL', NULL, '잘못된 주소'),
      (6, 1, 0, 'ASKING', 60000, '장터', 'https://example.com:8443/p6', 'unrelated/p6', '2026-11-24', 'MANUAL', NULL, '다른 키'),
      (7, 1, 0, 'ASKING', 70000, '장터', NULL, 'legacy/p7', '2026-11-24', 'MANUAL', NULL, '주소 없음'),
      (8, 1, 0, 'ASKING', 80000, '장터', 'https://example.com:8443/p8', NULL, '2026-11-24', 'MANUAL', NULL, '키 없음'),
      (9, 1, 0, 'ASKING', 90000, '장터', 'http:example.com:8443/p9', 'example.com/p9', '2026-11-24', 'MANUAL', NULL, '이전 주소 형식'),
      (10, 1, 0, 'ASKING', 100000, '장터', 'http:/example.com:8443/p10', 'example.com/p10', '2026-11-24', 'MANUAL', NULL, '이전 주소 형식');
    INSERT INTO price_history (price_record_id, price_type, amount_minor, currency, checked_date, source_name)
      VALUES (1, 'ASKING', 15000, 'KRW', '2026-11-20', '기존 출처');
  `);
  return { db, file };
}

it.each([
  ["https://www.example.com:8443/p/?utm_source=x", "example.com:8443/p"],
  ["http://m.example.com:8080/p", "example.com:8080/p"],
  ["https://[::1]:8443/p", "[::1]:8443/p"],
  ["https://example.com:443/p", "example.com/p"],
  ["http://example.com:80/p", "example.com/p"],
  ["https://example.com/p", "example.com/p"],
])("preserves nondefault port identity for %s", (raw, normalized) => {
  // Given / When
  const result = normalizeUrl(raw);
  // Then
  expect(result).toMatchObject({ ok: true, url: raw, normalized });
});

it("restores a legacy backup and repairs only port keys before CSV duplicate checks", async () => {
  // Given
  const legacy = legacyFixture();
  const before = legacy.db.prepare<[], { id: number; normalized_url: string | null }>("SELECT * FROM price_records ORDER BY id").all();
  const history = legacy.db.prepare("SELECT * FROM price_history").all();
  const items = legacy.db.prepare<[], Record<string, unknown>>("SELECT * FROM items ORDER BY id").all();
  legacy.db.close();
  const originalBytes = fs.readFileSync(legacy.file);
  const restored = path.join(directory, "restored.db");
  const expectedKeys = new Map([[1, "example.com:8443/p1"], [2, "example.com:8080/p2"], [3, "[::1]:8443/p3"], [9, "example.com:8443/p9"], [10, "example.com:8443/p10"]]);

  // When
  expect(validateBackup(legacy.file).ok).toBe(true);
  expect((await restoreBackup(legacy.file, restored)).ok).toBe(true);
  const current = openDb(restored);
  try {
    // Then
    expect(current.sqlite.prepare("SELECT * FROM price_records ORDER BY id").all()).toEqual(
      before.map(row => ({ ...row, normalized_url: expectedKeys.get(row.id) ?? row.normalized_url, trash_generation: 0, csv_row_key: null })),
    );
    expect(current.sqlite.prepare("SELECT * FROM price_history").all()).toEqual(history);
    expect(current.sqlite.prepare("SELECT * FROM items ORDER BY id").all()).toEqual(
      items.map(row => ({ ...row, sale_result_generation: 0, trash_generation: 0, chosen_scenario_id: null })),
    );
    expect(current.sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(current.sqlite.pragma("foreign_key_check")).toEqual([]);
    const item = getItem(current.db, false, 1);
    if (!item) throw new Error("Missing fixture item");
    const csv = [
      "price_type,amount,source_name,checked_date,source_url",
      "ASKING,12000,장터,2026-11-30,https://example.com:8443/p1",
      "ASKING,12000,장터,2026-11-30,https://example.com:443/p1",
      "ASKING,12000,장터,2026-11-30,https://example.com:9443/p1",
      "ASKING,12000,장터,2026-11-30,http://example.com:8080/p2",
      "ASKING,12000,장터,2026-11-30,http://example.com:8443/p9",
      "ASKING,12000,장터,2026-11-30,http://example.com:80/p9",
      "ASKING,12000,장터,2026-11-30,http://example.com:8443/p10",
      "ASKING,12000,장터,2026-11-30,http://example.com:80/p10",
    ].join("\n");
    const plan = planCsvImport(csv, "2026-11-30", listPricesForDedup(current.db, 1), item);
    expect(plan.errors.map(({ line }) => line)).toEqual([2, 5, 6, 8]);
    expect(plan.valid.map(({ line }) => line)).toEqual([3, 4, 7, 9]);
    expect(importPrices(current.db, item, plan.valid.map(({ value }) => value))).toBe(4);
    expect(planCsvImport(csv, "2026-11-30", listPricesForDedup(current.db, 1), item).valid).toEqual([]);
  } finally {
    current.close();
  }
  expect(fs.readFileSync(legacy.file)).toEqual(originalBytes);
  expect(validateBackup(restored).ok).toBe(true);
  const reopened = openDb(restored);
  try {
    expect(reopened.sqlite.prepare<[], number>("SELECT count(*) FROM price_records").pluck().get()).toBe(14);
    expect(reopened.sqlite.prepare<[], number>("SELECT count(*) FROM __drizzle_migrations").pluck().get()).toBe(migrationJournal.entries.length);
  } finally {
    reopened.close();
  }
});

it("rolls back without losing records when externally inconsistent keys conflict", () => {
  // Given
  const legacy = legacyFixture();
  legacy.db.exec(`INSERT INTO price_records (item_id, price_type, amount_minor, source_name, source_url, normalized_url, checked_date, input_route)
    VALUES (1, 'ASKING', 90000, '외부 수정', 'https://example.com:8443/p1', 'example.com:8443/p1', '2026-11-24', 'MANUAL')`);
  const before = legacy.db.prepare("SELECT * FROM price_records ORDER BY id").all();
  legacy.db.close();
  // When / Then
  expect(() => openDb(legacy.file)).toThrowError(expect.objectContaining({
    cause: expect.objectContaining({ code: "SQLITE_CONSTRAINT_UNIQUE" }),
  }));
  const unchanged = new Database(legacy.file);
  try {
    expect(unchanged.prepare("SELECT * FROM price_records ORDER BY id").all()).toEqual(before);
    expect(unchanged.prepare<[], number>("SELECT count(*) FROM __drizzle_migrations").pluck().get()).toBe(19);
    expect(unchanged.pragma("integrity_check", { simple: true })).toBe("ok");
  } finally {
    unchanged.close();
  }
});
