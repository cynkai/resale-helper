import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";
import { modelLookupKey } from "../domain/model-identifier";
import { normalizeIdentifier } from "../domain/isbn";
import { CATEGORIES } from "../domain/types";

export type Db = BetterSQLite3Database<typeof schema>;

export function resolveDbPath(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.DATABASE_PATH || "./data/resale.db");
}

/** DB 파일을 열고 마이그레이션을 적용한다. 테스트에서는 ":memory:" 또는 임시 파일 경로를 넘긴다. */
export function openDb(file: string): { db: Db; sqlite: Database.Database; close: () => void } {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  // 0019는 기존 키의 나머지 부분을 다시 정규화하지 않고 빠진 포트만 복구한다.
  sqlite.function("restore_url_port_0019", { deterministic: true, directOnly: true }, (sourceUrl: unknown, normalized: unknown) => {
    if (typeof normalized !== "string") return null;
    if (typeof sourceUrl !== "string") return normalized;
    const url = URL.parse(sourceUrl);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || !url.port || url.username || url.password) return normalized;
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    if (normalized !== host && !normalized.startsWith(`${host}/`) && !normalized.startsWith(`${host}?`)) return normalized;
    return `${host}:${url.port}${normalized.slice(host.length)}`;
  });
  sqlite.function("text_nfc", { deterministic: true, directOnly: true }, (value: unknown) =>
    typeof value === "string" ? value.normalize("NFC") : null,
  );
  sqlite.function("model_lookup_key", { deterministic: true, directOnly: true }, (identifier: unknown) =>
    typeof identifier === "string" ? modelLookupKey(identifier) : null,
  );
  sqlite.function("item_identifier_key", { deterministic: true, directOnly: true }, (identifier: unknown, category: unknown) => {
    const kind = CATEGORIES.find(value => value === category);
    return kind && typeof identifier === "string" ? normalizeIdentifier(identifier, kind) : null;
  });
  const db = drizzle(sqlite, { schema });
  try {
    migrate(db, { migrationsFolder: path.resolve(/*turbopackIgnore: true*/ process.cwd(), "drizzle") });
  } catch (error) {
    sqlite.close();
    throw error;
  }
  return { db, sqlite, close: () => sqlite.close() };
}

const globalForDb = globalThis as unknown as { __resaleConn?: { db: Db; sqlite: Database.Database } };

function conn() {
  if (!globalForDb.__resaleConn) globalForDb.__resaleConn = openDb(resolveDbPath());
  return globalForDb.__resaleConn;
}

/** 앱 전역 연결(개발 서버의 모듈 재로딩에도 하나만 유지). */
export function getDb(): Db {
  return conn().db;
}

/** 백업처럼 SQLite 자체 기능이 필요할 때만 쓴다. */
export function getSqlite(): Database.Database {
  return conn().sqlite;
}
