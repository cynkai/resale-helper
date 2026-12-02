import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreBackup, validateBackup } from "@/lib/db/backup";
import { openDb } from "@/lib/db/client";
import { seedDemo } from "@/lib/db/demo-seed";
import { createItem, listItems, listSaleReviews, listScenarios, setChosenMethod, upsertSaleResult, upsertScenario } from "@/lib/db/repo";
import type { ValidItemInput } from "@/lib/domain/item-input";
import { channelKey, countOutcomes, countTimeOutcomes, timeOutcome, groupOutcomes, reviewRow } from "@/lib/domain/review";

const book: ValidItemInput = {
  category: "BOOK",
  status: "OWNED",
  name: "백업 테스트 책",
  identifier: "9780306406157",
  condition: "GOOD",
  defects: null,
  components: null,
  memo: null,
  author: null,
  publisher: null,
  edition: null,
  hasWriting: "UNKNOWN",
  hasUnderline: "UNKNOWN",
  hasDamage: "UNKNOWN",
  hasSupplement: "UNKNOWN",
};

describe("판매 결과 돌아보기", () => {
  const base = { chosenSaleAmount: 19000, chosenNetAmount: 14335, expectedMinutes: 60, amount: 18000, costTotal: 4000, minutesSpent: 50 };
  it("판매금액·실수령액·시간 차이를 실제 − 예상으로 계산한다", () => {
    expect(reviewRow(base)).toEqual({ actualNet: 14000, saleDiff: -1000, netDiff: -335, minutesDiff: -10, outcome: "BELOW" });
    expect(reviewRow({ ...base, costTotal: 3000 }).outcome).toBe("ABOVE");
    expect(reviewRow({ ...base, costTotal: 3665 }).outcome).toBe("EQUAL");
  });
  it("실제 비용이 '모름'이면 0원으로 보지 않고 실수령액 비교를 하지 않는다", () => {
    const r = reviewRow({ ...base, costTotal: null });
    expect(r.actualNet).toBeNull();
    expect(r.netDiff).toBeNull();
    expect(r.outcome).toBe("UNKNOWN");
    expect(r.saleDiff).toBe(-1000);
  });
  it("선택 당시 실수령액이 불완전했거나 방법을 고르지 않았으면 비교 불가", () => {
    expect(reviewRow({ ...base, chosenNetAmount: null }).outcome).toBe("UNKNOWN");
    const none = reviewRow({ ...base, chosenSaleAmount: null, chosenNetAmount: null, expectedMinutes: null });
    expect(none).toMatchObject({ saleDiff: null, netDiff: null, minutesDiff: null, outcome: "UNKNOWN" });
  });
  it("건수만 센다", () => {
    const rows = [reviewRow(base), reviewRow({ ...base, costTotal: 0 }), reviewRow({ ...base, costTotal: null })];
    expect(countOutcomes(rows)).toEqual({ ABOVE: 1, EQUAL: 0, BELOW: 1, UNKNOWN: 1 });
  });
});

describe("시간 어림 돌아보기", () => {
  it("걸린 시간이 어림보다 많음/같음/적음을 가르고, 모르면 비교 불가", () => {
    expect(timeOutcome({ minutesDiff: 10 })).toBe("OVER");
    expect(timeOutcome({ minutesDiff: 0 })).toBe("EQUAL");
    expect(timeOutcome({ minutesDiff: -5 })).toBe("UNDER");
    expect(timeOutcome({ minutesDiff: null })).toBe("UNKNOWN");
  });
  it("건수만 센다", () => {
    expect(countTimeOutcomes([{ minutesDiff: 10 }, { minutesDiff: 30 }, { minutesDiff: null }, { minutesDiff: -1 }])).toEqual({ OVER: 2, EQUAL: 0, UNDER: 1, UNKNOWN: 1 });
  });
});

describe("판매 결과 묶어 보기", () => {
  const mk = (cat: string, channel: string, netDiff: number | null) => ({
    cat,
    channel,
    review: { actualNet: null, saleDiff: null, netDiff, minutesDiff: null, outcome: netDiff === null ? "UNKNOWN" : netDiff > 0 ? "ABOVE" : netDiff < 0 ? "BELOW" : "EQUAL" } as const,
  });
  const rows = [mk("BOOK", "가상장터", 100), mk("BOOK", " 가상장터 ".normalize("NFD"), -50), mk("CONSOLE", "Market A", null), mk("BOOK", "market  a", 0)];
  it("묶음별로 건수만 세고, 건수가 많은 묶음부터 보여 준다", () => {
    const g = groupOutcomes(rows, (r) => r.cat, (r) => r.review);
    expect(g).toEqual([
      { key: "BOOK", total: 3, counts: { ABOVE: 1, EQUAL: 1, BELOW: 1, UNKNOWN: 0 } },
      { key: "CONSOLE", total: 1, counts: { ABOVE: 0, EQUAL: 0, BELOW: 0, UNKNOWN: 1 } },
    ]);
    expect(JSON.stringify(g)).not.toMatch(/amount|net|sum|avg/i);
  });
  it("판매처는 한글 조합 방식과 공백·대소문자가 달라도 같은 곳으로 묶는다", () => {
    const g = groupOutcomes(rows, (r) => channelKey(r.channel), (r) => r.review);
    expect(Object.fromEntries(g.map((x) => [x.key, x.total]))).toEqual({ "market a": 2, 가상장터: 2 });
  });
  it("기록이 없으면 빈 목록", () => {
    expect(groupOutcomes([], () => "x", () => reviewRow({ chosenSaleAmount: null, chosenNetAmount: null, expectedMinutes: null, amount: 1, costTotal: null, minutesSpent: null }))).toEqual([]);
  });
});

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "resale-backup-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("판매 결과 조회", () => {
  it("현재 모드의 기록만 가져오고 고른 방법의 예상 시간을 붙인다", () => {
    const { db, close } = openDb(path.join(dir, "r.db"));
    const id = createItem(db, false, book);
    upsertScenario(db, id, "DIRECT", {
      saleAmount: 19000,
      basisPriceRecordId: null,
      basisPriceType: null,
      feeMode: "AMOUNT",
      feeAmount: 0,
      feeRateBp: null,
      shipping: 0,
      packing: 0,
      transport: 0,
      expectedMinutes: 60,
      memo: null,
    });
    setChosenMethod(db, false, id, listScenarios(db, id)[0]!.id);
    upsertSaleResult(db, false, id, { channel: "직거래", soldDate: "2026-11-10", amount: 18000, costTotal: 0, minutesSpent: 40, memo: null });
    seedDemo(db, "2026-11-11");
    const demoId = listItems(db, true)[0]!.item.id;
    upsertSaleResult(db, true, demoId, { channel: "가상", soldDate: "2026-11-09", amount: 1, costTotal: null, minutesSpent: null, memo: null });

    const real = listSaleReviews(db, false);
    expect(real).toHaveLength(1);
    expect(real[0]!.item.id).toBe(id);
    expect(real[0]!.expectedMinutes).toBe(60);
    const demo = listSaleReviews(db, true);
    expect(demo.map((r) => r.item.id)).toEqual([demoId]);
    expect(demo[0]!.expectedMinutes).toBeNull();
    close();
  });
});

describe("백업 검증과 복구", () => {
  function makeDb(file: string, name: string) {
    const { db, close } = openDb(file);
    createItem(db, false, { ...book, name });
    close();
  }

  function runRestoreCli(target: string, ...args: string[]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore.ts", ...args], {
      env: { ...process.env, DATABASE_PATH: target },
      encoding: "utf8",
    });
    if (result.error) throw result.error;
    return result;
  }

  it("이 앱의 DB는 통과하고, SQLite가 아니거나 다른 앱의 DB는 거부한다", () => {
    const good = path.join(dir, "good.db");
    makeDb(good, "책");
    expect(validateBackup(good)).toEqual({ ok: true, items: 1, prices: 0 });

    const text = path.join(dir, "note.db");
    fs.writeFileSync(text, "hello");
    expect(validateBackup(text)).toMatchObject({ ok: false, error: expect.stringContaining("SQLite") });

    const foreign = path.join(dir, "foreign.db");
    const f = new Database(foreign);
    f.exec("create table something (id integer)");
    f.close();
    expect(validateBackup(foreign)).toMatchObject({ ok: false, error: expect.stringContaining("백업 파일이 아닙니다") });
    expect(validateBackup(path.join(dir, "none.db")).ok).toBe(false);
  });

  it("확인 명령은 WAL에 있는 자료까지 세고 원본과 복구 대상은 바꾸지 않는다", () => {
    const source = path.join(dir, "백업 자료.db");
    const target = path.join(dir, "현재 자료.db");
    makeDb(target, "지금 책");
    const originalTarget = fs.readFileSync(target);
    const live = openDb(source);
    try {
      live.sqlite.pragma("wal_checkpoint(TRUNCATE)");
      const main = fs.readFileSync(source);
      createItem(live.db, false, { ...book, name: "WAL에만 있는 책" });
      const wal = fs.readFileSync(`${source}-wal`);
      expect(wal.length).toBeGreaterThan(0);
      const files = fs.readdirSync(dir);

      const checked = runRestoreCli(target, "--check", source);
      expect(checked.status).toBe(0);
      expect(checked.stdout).toContain("실제 물건 1개, 실제 가격 자료 0건");
      expect(fs.readFileSync(source)).toEqual(main);
      expect(fs.readFileSync(`${source}-wal`)).toEqual(wal);
      expect(fs.readFileSync(target)).toEqual(originalTarget);
      expect(fs.readdirSync(dir)).toEqual(files);
    } finally {
      live.close();
    }
  });

  it("확인에 실패하거나 알 수 없는 인수가 있으면 복구 대상 경로를 건드리지 않는다", () => {
    const source = path.join(dir, "backup.db");
    makeDb(source, "백업 책");
    const target = path.join(dir, "untouched", "resale.db");
    const checked = runRestoreCli(target, "--check", path.join(dir, "missing.db"));
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain("백업을 확인할 수 없습니다");
    const ambiguous = runRestoreCli(target, source, "--check");
    expect(ambiguous.status).toBe(1);
    expect(ambiguous.stderr).toContain("사용법");
    expect(runRestoreCli(target, "--check").status).toBe(1);
    expect(fs.existsSync(path.dirname(target))).toBe(false);
  });

  it("참조가 끊어진 백업은 확인과 복구에서 거부하고 기존 DB를 보존한다", async () => {
    const source = path.join(dir, "backup.db");
    const target = path.join(dir, "resale.db");
    makeDb(source, "백업 책");
    makeDb(target, "지금 책");
    const bad = new Database(source);
    bad.pragma("foreign_keys = OFF");
    bad.prepare("insert into sale_results (item_id, channel, sold_date, amount) values (?, ?, ?, ?)").run(123, "장터", "2026-11-01", 1000);
    expect(bad.pragma("integrity_check", { simple: true })).toBe("ok");
    bad.close();

    const before = fs.readFileSync(target);
    expect(validateBackup(source)).toMatchObject({ ok: false, error: expect.stringContaining("foreign_key_check") });
    const checked = runRestoreCli(target, "--check", source);
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain("foreign_key_check");
    expect(await restoreBackup(source, target)).toMatchObject({ ok: false, error: expect.stringContaining("foreign_key_check") });
    expect(fs.readFileSync(target)).toEqual(before);
    expect(fs.readdirSync(dir).some((file) => file.includes("before-restore"))).toBe(false);
  });

  it.each([
    ["필요한 열 없음", "alter table sale_results drop column memo", "sale_results.memo"],
    ["필요한 인덱스 없음", "drop index price_url_uq", "price_url_uq"],
    ["테이블을 대신하는 뷰", "alter table lookup_cache rename to old_cache; create view lookup_cache as select * from old_cache", "없는 테이블: lookup_cache"],
    ["이 앱보다 새 버전", "update __drizzle_migrations set created_at = created_at + 1 where created_at = (select max(created_at) from __drizzle_migrations)", "새 버전"],
    ["빠진 변경 기록", "delete from __drizzle_migrations where created_at = (select min(created_at) from __drizzle_migrations)", "변경 기록"],
  ])("무결성 검사에 통과해도 복구할 수 없는 DB를 거부한다: %s", async (_name, change, error) => {
    const source = path.join(dir, "backup.db");
    const target = path.join(dir, "resale.db");
    makeDb(source, "백업 책");
    makeDb(target, "지금 책");
    const bad = new Database(source);
    bad.exec(change);
    expect(bad.pragma("integrity_check", { simple: true })).toBe("ok");
    bad.close();

    const before = fs.readFileSync(target);
    expect(validateBackup(source)).toMatchObject({ ok: false, error: expect.stringContaining(error) });
    expect(await restoreBackup(source, target)).toMatchObject({ ok: false, error: expect.stringContaining(error) });
    expect(fs.readFileSync(target)).toEqual(before);
    expect(fs.readdirSync(dir).some((file) => file.includes("before-restore"))).toBe(false);
  });

  it("복구하면 현재 DB를 안전 사본으로 남기고 백업 내용으로 바꾼다", async () => {
    const current = path.join(dir, "resale.db");
    const backup = path.join(dir, "backup.db");
    makeDb(current, "지금 책");
    makeDb(backup, "백업 책");

    const r = await restoreBackup(backup, current, new Date("2026-11-11T00:00:00Z"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.safetyCopy).toContain("before-restore-2026-11-11");

    const reopened = openDb(current);
    expect(listItems(reopened.db, false).map((x) => x.item.name)).toEqual(["백업 책"]);
    reopened.close();
    const safety = openDb(r.safetyCopy!);
    expect(listItems(safety.db, false).map((x) => x.item.name)).toEqual(["지금 책"]);
    safety.close();
  });

  it("복구 전 사본에 WAL의 큰 자료까지 담고 DB 전체를 JS 버퍼로 만들지 않는다", async () => {
    const source = path.join(dir, "backup.db");
    const target = path.join(dir, "current.db");
    makeDb(source, "복구할 책");
    makeDb(target, "보존할 책");
    const live = openDb(target);
    const serialize = vi.spyOn(Database.prototype, "serialize");
    try {
      live.sqlite.pragma("wal_autocheckpoint = 0");
      live.sqlite.pragma("wal_checkpoint(TRUNCATE)");
      live.sqlite.exec("create table pending_data(payload blob); insert into pending_data values(zeroblob(4194304))");
      expect(fs.statSync(`${target}-wal`).size).toBeGreaterThan(4194304);

      const result = await restoreBackup(source, target);
      if (!result.ok || !result.safetyCopy) throw new Error(JSON.stringify(result));
      expect(serialize).not.toHaveBeenCalled();
      expect(validateBackup(result.safetyCopy)).toEqual({ ok: true, items: 1, prices: 0 });
      const safety = new Database(result.safetyCopy, { readonly: true });
      try {
        expect(safety.prepare("select length(payload) from pending_data").pluck().get()).toBe(4194304);
        expect(safety.prepare("select name from items").pluck().all()).toEqual(["보존할 책"]);
      } finally {
        safety.close();
      }
      expect(live.sqlite.prepare("select name from items").pluck().all()).toEqual(["복구할 책"]);
      expect(live.sqlite.prepare("select name from sqlite_master where name = 'pending_data'").get()).toBeUndefined();
    } finally {
      serialize.mockRestore();
      live.close();
    }
  });

  it("복구 전 사본 쓰기에 실패하면 불완전한 파일을 지우고 현재 DB를 보존한다", async () => {
    const source = path.join(dir, "backup.db");
    const target = path.join(dir, "current.db");
    makeDb(source, "복구할 책");
    makeDb(target, "현재 책");
    const before = fs.readFileSync(target);
    const copy = vi.spyOn(Database.prototype, "backup").mockImplementationOnce(async (destination) => {
      fs.writeFileSync(destination, "partial");
      throw new Error("디스크 공간 부족");
    });
    try {
      const result = await restoreBackup(source, target);
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("디스크 공간 부족") });
      expect(fs.readFileSync(target)).toEqual(before);
      expect(fs.readdirSync(dir).some(name => name.includes("before-restore"))).toBe(false);
    } finally {
      copy.mockRestore();
    }
  });

  it("비어 있는 기존 파일도 안전 사본으로 남기고 복구한다", async () => {
    const source = path.join(dir, "backup.db");
    const target = path.join(dir, "empty.db");
    makeDb(source, "복구할 책");
    fs.writeFileSync(target, "");
    const result = await restoreBackup(source, target);
    if (!result.ok || !result.safetyCopy) throw new Error(JSON.stringify(result));
    expect(fs.statSync(result.safetyCopy).size).toBe(0);
    expect(validateBackup(target)).toEqual({ ok: true, items: 1, prices: 0 });
  });

  it.each(["resale.db", "new/resale.db"])("WAL에만 기록된 물건까지 %s에 복구한다", async (target) => {
    const source = path.join(dir, "backup.db");
    const current = path.join(dir, target);
    const live = openDb(source);
    try {
      live.sqlite.pragma("wal_checkpoint(TRUNCATE)");
      createItem(live.db, false, { ...book, name: "최근에 등록한 책" });
      expect(await restoreBackup(source, current)).toEqual({ ok: true, safetyCopy: null, items: 1, prices: 0 });
      const restored = openDb(current);
      try {
        expect(listItems(restored.db, false).map((x) => x.item.name)).toEqual(["최근에 등록한 책"]);
      } finally {
        restored.close();
      }
    } finally {
      live.close();
    }
  });

  it("안전 사본 이름이 겹치면 원래 사본과 현재 자료를 모두 보존한다", async () => {
    const backup = path.join(dir, "backup.db");
    const current = path.join(dir, "resale.db");
    const time = new Date("2026-11-11T00:00:00Z");
    makeDb(backup, "백업 책");
    makeDb(current, "처음 책");
    const first = await restoreBackup(backup, current, time);
    if (!first.ok || !first.safetyCopy) throw new Error("첫 복구 실패");

    const edited = openDb(current);
    createItem(edited.db, false, { ...book, name: "새 책" });
    edited.close();
    expect((await restoreBackup(backup, current, time)).ok).toBe(false);
    expect(validateBackup(current)).toMatchObject({ ok: true, items: 2 });
    const saved = openDb(first.safetyCopy);
    try {
      expect(listItems(saved.db, false).map((x) => x.item.name)).toEqual(["처음 책"]);
    } finally {
      saved.close();
    }
  });

  it("현재 DB를 다른 연결이 쓰고 있으면 복구 성공을 보고하지 않고 자료를 보존한다", async () => {
    const backup = path.join(dir, "backup.db");
    const current = path.join(dir, "resale.db");
    makeDb(backup, "백업 책");
    makeDb(current, "지금 책");
    const busy = openDb(current);
    try {
      busy.sqlite.exec("BEGIN IMMEDIATE");
      expect((await restoreBackup(backup, current)).ok).toBe(false);
      busy.sqlite.exec("ROLLBACK");
      expect(listItems(busy.db, false).map((x) => x.item.name)).toEqual(["지금 책"]);
    } finally {
      busy.close();
    }
  });

  it("검증에 실패한 파일로는 현재 DB를 건드리지 않는다", async () => {
    const current = path.join(dir, "resale.db");
    makeDb(current, "지금 책");
    const before = fs.readFileSync(current);
    const bad = path.join(dir, "bad.db");
    fs.writeFileSync(bad, "not sqlite");
    expect((await restoreBackup(bad, current)).ok).toBe(false);
    expect(fs.readFileSync(current).equals(before)).toBe(true);
    expect(fs.readdirSync(dir).some((f) => f.includes("before-restore"))).toBe(false);
  });
});
