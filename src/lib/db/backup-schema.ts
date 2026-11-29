import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

type Journal = { entries: { idx: number; when: number }[] };
type SchemaSnapshot = { tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }> };

/** 백업에 기록된 마이그레이션까지의 테이블·열·인덱스를 확인한다. 이전 버전의 백업은 이후 열이 없어도 된다. */
export function backupSchemaError(db: Database.Database, actualTables: ReadonlySet<string>): string | null {
  const meta = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "drizzle", "meta");
  const { entries } = JSON.parse(fs.readFileSync(path.join(meta, "_journal.json"), "utf8")) as Journal;
  const applied = db.prepare<[], number | null>("select created_at from __drizzle_migrations order by created_at").pluck().all();
  const newest = applied.at(-1);
  if (newest != null && newest > (entries.at(-1)?.when ?? 0)) {
    return "이 백업은 현재보다 새 버전의 앱에서 만들었습니다. 앱을 업데이트한 뒤 확인해 주세요.";
  }
  const level = entries[applied.length - 1];
  if (!level || applied.some((date, i) => date !== entries[i]?.when)) {
    return "백업의 DB 변경 기록을 확인할 수 없습니다.";
  }

  const name = `${String(level.idx).padStart(4, "0")}_snapshot.json`;
  const { tables } = JSON.parse(fs.readFileSync(path.join(meta, name), "utf8")) as SchemaSnapshot;
  const columnsOf = db.prepare<[string], string>("select name from pragma_table_info(?)").pluck();
  const indexesOf = db.prepare<[string], string>("select name from pragma_index_list(?)").pluck();
  for (const [table, spec] of Object.entries(tables)) {
    if (!actualTables.has(table)) return `백업의 DB 구조가 올바르지 않습니다(없는 테이블: ${table}).`;
    const columns = new Set(columnsOf.all(table));
    const column = Object.keys(spec.columns).find((key) => !columns.has(key));
    if (column) return `백업의 DB 구조가 올바르지 않습니다(없는 열: ${table}.${column}).`;
    const indexes = new Set(indexesOf.all(table));
    const index = Object.keys(spec.indexes).find((key) => !indexes.has(key));
    if (index) return `백업의 DB 구조가 올바르지 않습니다(없는 인덱스: ${index}).`;
  }
  return null;
}
