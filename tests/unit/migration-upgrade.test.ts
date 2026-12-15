import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreBackup, validateBackup } from "@/lib/db/backup";
import { openDb } from "@/lib/db/client";
import { clearDemo, deleteSaleResult, getImportSettings, getItem, getSaleResult, listFullExportSources, listItems, listPriceHistory, listPrices, listSaleReviews, listScenarios, listTrashedItems, listTrashedPrices, listTriageCandidates, restoreItem, restorePrice, saleResultRevision, setImportTokenHash, upsertSaleResult } from "@/lib/db/repo";
import { buildFullExport } from "@/lib/domain/full-export";
import { chosenScenario, isChoiceOutdated, primaryScenario } from "@/lib/domain/scenario";

// 예전 버전의 DB(자료가 들어 있는 상태)에 새 마이그레이션을 올려도 자료가 그대로이고 앱이 그 자료를 읽을 수 있는지 확인한다.
// 기준: 0005까지 적용된 DB(판매처별 계산·휴지통 등이 생기기 전).
const BASE_MIGRATIONS = 6;

let tmpDir: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resale-upgrade-"));
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

/** drizzle 폴더를 복사하되 저널을 앞의 n개로 잘라 "예전 버전"의 마이그레이션 폴더를 만든다. */
function oldMigrationsFolder(n: number): string {
  const src = path.resolve(process.cwd(), "drizzle");
  const dst = path.join(tmpDir, "drizzle-old");
  fs.cpSync(src, dst, { recursive: true });
  const journalFile = path.join(dst, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalFile, "utf8")) as { entries: { idx: number }[] };
  expect(journal.entries.length).toBeGreaterThan(n);
  journal.entries = journal.entries.filter((e) => e.idx < n);
  fs.writeFileSync(journalFile, JSON.stringify(journal));
  return dst;
}

describe("예전 DB에 새 마이그레이션 올리기", () => {
  it("0024 선택은 당시 존재한 계산에만 연결하고, 다시 복원해도 끊어진 선택은 되살리지 않는다", async () => {
    const file = path.join(tmpDir, "old-choice.db");
    const old = new Database(file);
    try {
      old.function("restore_url_port_0019", (_source: unknown, normalized: unknown) => normalized);
      migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(25) });
      old.exec(`
        insert into items (id, category, name, condition, is_demo)
          values (1, 'CONSOLE', '같은 계산을 고침', 'GOOD', 0),
                 (2, 'CONSOLE', '계산 삭제', 'GOOD', 0),
                 (3, 'CONSOLE', '선택 후 새 계산', 'GOOD', 0),
                 (4, 'CONSOLE', '선택과 같은 초에 다른 금액', 'GOOD', 0),
                 (5, 'CONSOLE', '데모', 'GOOD', 1);
        update items set chosen_method = 'DIRECT', chosen_channel = '장터',
          chosen_sale_amount = 12000, chosen_at = '2026-12-11 01:00:00';
        update items set deleted_at = '2026-12-12 02:00:00' where id = 1;
        insert into cost_scenarios (id, item_id, method, channel, sale_amount, created_at)
          values (11, 1, 'DIRECT', '장터', 24000, '2026-12-11 00:59:59'),
                 (12, 2, 'BUYBACK', '장터', 12000, '2026-12-11 00:59:59'),
                 (13, 3, 'DIRECT', '장터', 12000, '2026-12-11 01:00:01'),
                 (14, 4, 'DIRECT', '장터', 24000, '2026-12-11 01:00:00'),
                 (15, 5, 'DIRECT', '장터', 12000, '2026-12-11 01:00:00');
      `);
    } finally {
      old.close();
    }

    const upgradedFile = path.join(tmpDir, "upgraded-choice.db");
    expect(await restoreBackup(file, upgradedFile)).toMatchObject({ ok: true, items: 4 });
    const upgraded = openDb(upgradedFile);
    try {
      expect(restoreItem(upgraded.db, false, 1)).toBe(true);
      expect(getItem(upgraded.db, false, 1)).toMatchObject({ chosenScenarioId: 11, chosenSaleAmount: 12000 });
      expect(getItem(upgraded.db, true, 5)?.chosenScenarioId).toBe(15);
      clearDemo(upgraded.db);
      upgraded.sqlite.exec(`
        insert into cost_scenarios (item_id, method, channel, sale_amount)
          values (2, 'DIRECT', '장터', 24000);
      `);
    } finally {
      upgraded.close();
    }

    expect(await restoreBackup(upgradedFile, file)).toMatchObject({ ok: true, items: 4 });
    const restored = openDb(file);
    try {
      expect(restored.sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(getItem(restored.db, true, 5)).toBeUndefined();
      expect(chosenScenario(getItem(restored.db, false, 1)!, listScenarios(restored.db, 1))?.saleAmount).toBe(24000);
      for (const id of [2, 3, 4]) {
        const item = getItem(restored.db, false, id)!;
        expect(item).toMatchObject({ chosenScenarioId: null, chosenMethod: "DIRECT", chosenSaleAmount: 12000 });
        expect(chosenScenario(item, listScenarios(restored.db, id))).toBeUndefined();
      }
    } finally {
      restored.close();
    }
  });

  it("0023 백업의 같은 값인 CSV 가격도 그대로 복원하고 과거 파일의 행은 추정하지 않는다", async () => {
    const file = path.join(tmpDir, "old-csv.db");
    const old = new Database(file);
    let previous: unknown[];
    try {
      old.function("restore_url_port_0019", (_source: unknown, normalized: unknown) => normalized);
      migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(24) });
      old.exec(`
        insert into items (id, category, name, condition) values (1, 'CONSOLE', '게임기', 'GOOD');
        insert into price_records (id, item_id, price_type, amount_minor, source_name, checked_date, input_route, memo)
          values (11, 1, 'ASKING', 12000, '장터', '2026-11-15', 'CSV', null),
                 (12, 1, 'ASKING', 12000, '장터', '2026-11-15', 'CSV', '별도 관측');
      `);
      previous = old.prepare("select * from price_records order by id").all();
    } finally {
      old.close();
    }
    const restoredFile = path.join(tmpDir, "restored-csv.db");
    expect(validateBackup(file)).toEqual({ ok: true, items: 1, prices: 2 });
    expect(await restoreBackup(file, restoredFile)).toMatchObject({ ok: true, items: 1, prices: 2 });
    const upgraded = openDb(restoredFile);
    try {
      expect(upgraded.sqlite.prepare("select * from price_records order by id").all()).toEqual(
        previous.map(row => ({ ...(row as object), csv_row_key: null })),
      );
      expect(upgraded.sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(upgraded.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      upgraded.close();
    }
    expect(validateBackup(restoredFile)).toEqual({ ok: true, items: 1, prices: 2 });
  });

  it("0022 백업의 토큰을 보존하고 오래된 재발급·폐기 요청으로 다음 토큰을 변경하지 않는다", async () => {
    const file = path.join(tmpDir, "old-token.db");
    const old = new Database(file);
    const first = "a".repeat(64), second = "b".repeat(64);
    const issued = "2026-12-01 03:00:00";
    try {
      old.function("restore_url_port_0019", (_source: unknown, normalized: unknown) => normalized);
      migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(23) });
      old.prepare("insert into user_settings (is_demo, import_token_hash, import_token_created_at, time_value_per_hour) values (0, ?, ?, 19000)").run(first, issued);
    } finally {
      old.close();
    }
    const restoredFile = path.join(tmpDir, "restored-token.db");
    expect(await restoreBackup(file, restoredFile)).toMatchObject({ ok: true });
    const session = openDb(restoredFile);
    try {
      expect(getImportSettings(session.db)).toMatchObject({ tokenHash: first, tokenCreatedAt: issued });
      setImportTokenHash(session.db, second, 0);
      setImportTokenHash(session.db, null, 0);
      expect(getImportSettings(session.db).tokenHash === second).toBe(true);
      expect(setImportTokenHash(session.db, first, 0)).toBeNull();
      expect(setImportTokenHash(session.db, null, 1)).toBe(2);
      expect(setImportTokenHash(session.db, first, 0)).toBeNull();
      expect(getImportSettings(session.db)).toMatchObject({ tokenHash: null, tokenCreatedAt: null, tokenGeneration: 2 });
      expect(session.sqlite.prepare("select time_value_per_hour from user_settings where is_demo=0").pluck().get()).toBe(19000);
    } finally {
      session.close();
    }
  });

  it("0021 백업의 휴지통 물건과 가격 자료는 업그레이드 직후에도 되살릴 수 있다", async () => {
    const file = path.join(tmpDir, "old-trash.db");
    const old = new Database(file);
    try {
      old.function("restore_url_port_0019", (_source: unknown, normalized: unknown) => normalized);
      migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(22) });
      old.exec(`
        insert into items (id, category, name, condition, deleted_at)
          values (1, 'CONSOLE', '예전 기기', 'GOOD', '2026-11-30 11:30:00');
        insert into price_records (id, item_id, price_type, amount_minor, source_name, checked_date, input_route, deleted_at)
          values (2, 1, 'ASKING', 12000, '예전 장터', '2026-11-29', 'MANUAL', '2026-11-29 12:00:00');
      `);
    } finally {
      old.close();
    }

    const restoredFile = path.join(tmpDir, "restored-trash.db");
    expect(await restoreBackup(file, restoredFile)).toMatchObject({ ok: true, items: 1, prices: 1 });
    const upgraded = openDb(restoredFile);
    try {
      const item = listTrashedItems(upgraded.db, false)[0]!;
      expect(item.item).toMatchObject({ id: 1, name: "예전 기기", trashGeneration: 0 });
      expect(restoreItem(upgraded.db, false, 1, item.revision)).toBe(true);
      const price = listTrashedPrices(upgraded.db, false)[0]!;
      expect(price.p).toMatchObject({ id: 2, amountMinor: 12000, trashGeneration: 0 });
      expect(restorePrice(upgraded.db, false, 2, price.revision)).toBe(1);
      expect(listPrices(upgraded.db, 1)).toMatchObject([{ sourceName: "예전 장터" }]);
    } finally {
      upgraded.close();
    }
  });

  it("0019 DB에 취소 세대를 추가하고 백업 복구 뒤에도 취소 전 초안을 차단한다", async () => {
    // Given: 바로 전 버전에서 보유하던 물건과 첫 판매 전에 연 초안.
    const file = path.join(tmpDir, "before-generation.db");
    const old = new Database(file);
    old.function("restore_url_port_0019", (source: unknown, normalized: unknown) => normalized);
    migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(20) });
    old.exec("insert into items (id, category, status, name, condition) values (1, 'CONSOLE', 'LISTED', '복구 시험 게임기', 'GOOD')");
    expect(old.prepare("select name from pragma_table_info('items') where name = 'sale_result_generation'").get()).toBeUndefined();
    old.close();
    const input = { channel: "직거래", soldDate: "2026-11-27", amount: 15000, costTotal: 0, minutesSpent: null, memo: null };
    const originalRevision = "unrecorded";

    // When: 최신 버전에서 판매를 기록·취소하고, 그 DB의 백업을 복구한다.
    const upgraded = openDb(file);
    try {
      expect(getItem(upgraded.db, false, 1)?.saleResultGeneration).toBe(0);
      const saved = upsertSaleResult(upgraded.db, false, 1, input, originalRevision);
      if (!saved.ok) throw new Error("판매 결과 생성 실패");
      expect(deleteSaleResult(upgraded.db, false, 1, saved.revision, "LISTED")).toEqual({ ok: true });
    } finally {
      upgraded.close();
    }
    const restoredFile = path.join(tmpDir, "generation-restored.db");
    expect(validateBackup(file)).toEqual({ ok: true, items: 1, prices: 0 });
    expect(await restoreBackup(file, restoredFile)).toMatchObject({ ok: true, items: 1, prices: 0 });

    // Then: 복구 후에도 세대가 남고 오래된 초안은 차단되며 새 거래는 저장된다.
    const restored = openDb(restoredFile);
    try {
      const item = getItem(restored.db, false, 1);
      expect(item).toMatchObject({ name: "복구 시험 게임기", status: "LISTED", saleResultGeneration: 1 });
      if (!item) throw new Error("복구한 물건 없음");
      expect(upsertSaleResult(restored.db, false, 1, input, originalRevision)).toEqual({ ok: false, reason: "RESULT_CHANGED" });
      expect(getSaleResult(restored.db, 1)).toBeUndefined();
      expect(upsertSaleResult(restored.db, false, 1, input, saleResultRevision(undefined, item.saleResultGeneration)).ok).toBe(true);
    } finally {
      restored.close();
    }
  });

  it("예전 백업을 복구한 뒤 자료가 그대로 남고 새 칸은 '없음/모름'으로 채워진다", async () => {
    const file = path.join(tmpDir, "old.db");
    const old = new Database(file);
    old.pragma("journal_mode = WAL");
    old.pragma("foreign_keys = ON");
    migrate(drizzle(old), { migrationsFolder: oldMigrationsFolder(BASE_MIGRATIONS) });

    // 예전 스키마에 있던 칸만 써서 자료를 넣는다.
    old.exec(`
      insert into items (id, is_demo, category, status, name, identifier, condition, chosen_method, chosen_sale_amount, chosen_net_amount, chosen_at)
        values (1, 0, 'CONSOLE', 'OWNED', '예전 게임기', 'OLD-1', 'GOOD', 'DIRECT', 20000, 17000, '2026-11-10 01:00:00'),
               (2, 0, 'BOOK', 'OWNED', '예전 책', '9780306406157', 'FAIR', null, null, null, null),
               (3, 1, 'CONSOLE', 'OWNED', '(데모) 예전 물건', null, 'GOOD', null, null, null, null);
      insert into price_records (id, item_id, is_demo, price_type, amount_minor, currency, source_name, external_id, checked_date, input_route)
        values (1, 1, 0, 'ASKING', 21000, 'KRW', '가 장터', 'A-1', '2026-11-01', 'MANUAL'),
               (2, 1, 0, 'ASKING', 1250, 'USD', '해외', 'U-1', '2026-11-02', 'CSV'),
               (3, 2, 0, 'BUYBACK_QUOTE', 6000, 'KRW', '가 서점', 'B-1', '2026-11-03', 'MANUAL');
      insert into price_history (price_record_id, price_type, amount_minor, currency, checked_date)
        values (1, 'ASKING', 24000, 'KRW', '2026-10-20');
      insert into cost_scenarios (id, item_id, method, sale_amount, fee_mode, fee_amount, shipping, packing, transport, expected_minutes)
        values (1, 1, 'BUYBACK', 15000, 'AMOUNT', 0, 0, 0, 0, 20),
               (2, 1, 'DIRECT', 20000, 'AMOUNT', 0, 3000, 0, 0, 80),
               (3, 2, 'BUYBACK', 6000, 'AMOUNT', 0, 0, 0, null, null);
      update cost_scenarios set created_at = '2026-11-09 12:00:00' where id = 2;
      insert into sale_results (id, item_id, channel, sold_date, amount, cost_total, minutes_spent)
        values (1, 1, '가 장터', '2026-11-12', 19000, 3000, 90);
    `);
    const appliedBefore = (old.prepare("select count(*) n from __drizzle_migrations").get() as { n: number }).n;
    expect(appliedBefore).toBe(BASE_MIGRATIONS);
    old.close();

    const before = fs.readFileSync(file);
    const restored = path.join(tmpDir, "restored.db");
    expect(validateBackup(file)).toEqual({ ok: true, items: 2, prices: 3 });
    expect(await restoreBackup(file, restored)).toEqual({ ok: true, items: 2, prices: 3, safetyCopy: null });
    expect(fs.readFileSync(file)).toEqual(before);

    // 지금 버전의 앱이 복구한 DB를 열 때 남은 마이그레이션이 적용된다.
    const { db, sqlite, close } = openDb(restored);
    try {
      const appliedAfter = (sqlite.prepare("select count(*) n from __drizzle_migrations").get() as { n: number }).n;
      expect(appliedAfter).toBeGreaterThan(BASE_MIGRATIONS);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);

      // 물건: 모두 살아 있고(휴지통 아님), 새 칸은 비어 있다
      const real = listItems(db, false);
      expect(real.map((r) => r.item.name).sort()).toEqual(["예전 게임기", "예전 책"]);
      expect(listItems(db, true).map((r) => r.item.name)).toEqual(["(데모) 예전 물건"]);
      const sold = getItem(db, false, 1)!;
      expect(sold).toMatchObject({ status: "SOLD", deletedAt: null, purchaseAmount: null, purchaseDate: null, chosenMethod: "DIRECT", chosenChannel: null, chosenSaleAmount: 20000, saleResultGeneration: 0 });

      // 가격 자료: 금액·유형 그대로, 새 칸(환율, 구성 일치)은 모름
      const prices = listPrices(db, 1);
      expect(prices.map((p) => [p.priceType, p.amountMinor, p.currency])).toEqual([
        ["ASKING", 1250, "USD"],
        ["ASKING", 21000, "KRW"],
      ]);
      expect(prices.every((p) => p.fxRateE4 === null && p.fxDate === null && p.componentsMatch === "UNKNOWN" && p.includedInComparison)).toBe(true);
      expect(listPriceHistory(db, 1).get(1)).toMatchObject([{ amountMinor: 24000, checkedDate: "2026-10-20", sourceName: null }]);
      const out = buildFullExport({ demo: false, exportedDate: "2026-11-30", sources: listFullExportSources(db, false) });
      const oldPrice = out.items.find((item) => item.id === 1)?.prices.find((p) => p.id === 1);
      expect(oldPrice).toMatchObject({ sourceName: "가 장터", previousValues: [{ amount: 24000, sourceName: null }] });

      // 계산: 이름 없는 계산 하나씩으로 남고, 방식마다 하나뿐이라 표시 없이도 기준이다
      const scs = listScenarios(db, 1);
      expect(scs.map((s) => [s.method, s.channel, s.isPrimary, s.saleAmount])).toEqual([
        ["BUYBACK", "", false, 15000],
        ["DIRECT", "", false, 20000],
      ]);
      expect(primaryScenario(scs, "DIRECT")?.saleAmount).toBe(20000);
      // 예전 선택(판매처 이름 칸이 없던 때)이 그 계산을 가리키고, 낡은 선택으로 보이지 않는다
      const chosen = chosenScenario(sold, scs);
      expect(chosen?.id).toBe(2);
      expect(isChoiceOutdated(sold, chosen)).toBe(false);
      expect(listScenarios(db, 2)[0]).toMatchObject({ transport: null, expectedMinutes: null }); // 모름은 모름으로 남는다

      // 예전 선택에는 당시 시간·항목별 비용이 없다. 현재 계산으로 과거 어림을 추측하지 않는다.
      const reviews = listSaleReviews(db, false);
      expect(reviews).toHaveLength(1);
      expect(reviews[0]!.result).toMatchObject({ amount: 19000, costTotal: 3000, feeActual: null, shippingActual: null });
      expect(reviews[0]!.expectedMinutes).toBeNull();
      expect(sold.chosenEstimate).toBeNull();

      // 배분: 아직 팔지 않은 물건만
      expect(listTriageCandidates(db, false).map((c) => c.item.name)).toEqual(["예전 책"]);
    } finally {
      close();
    }
  });
});
