// 앱 안에서 만드는 백업 사본. DB 파일 옆의 backups/<db이름>/ 폴더에 쌓아 둔다.
// 사용자가 버튼을 눌렀을 때만 만든다(예약·자동 실행 없음). 자동으로 지우지도 않는다.
// 파일 이름은 앱이 정한 형식만 받는다(경로를 끼워 넣을 수 없게).

import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { validateBackup } from "./backup";

/** 사본을 두는 폴더. DB 파일마다 따로 둔다(테스트용 DB의 사본이 실제 DB의 사본과 섞이지 않게). */
export function snapshotDir(dbPath: string): string {
  return path.join(path.dirname(dbPath), "backups", path.basename(dbPath, path.extname(dbPath)));
}

function prefix(dbPath: string): string {
  return path.basename(dbPath, path.extname(dbPath)).replace(/[^A-Za-z0-9_-]/g, "_");
}

/** 한국 시간 기준 YYYYMMDD-HHMMSS */
function stamp(now: Date): string {
  const s = new Date(now.getTime() + 9 * 3600 * 1000).toISOString(); // Asia/Seoul = UTC+9 고정
  return `${s.slice(0, 10).replace(/-/g, "")}-${s.slice(11, 19).replace(/:/g, "")}`;
}

/** 이 DB의 사본 파일 이름인지(형식이 맞는 이름만 다룬다). */
export function isSnapshotName(dbPath: string, name: string): boolean {
  const m = /^([A-Za-z0-9_-]+)-\d{8}-\d{6}\.db$/.exec(name);
  return m !== null && m[1] === prefix(dbPath);
}

export type Snapshot = { name: string; bytes: number; createdLabel: string };

function label(name: string): string {
  const m = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/.exec(name)!;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
}

/** 최근에 만든 것부터. */
export function listSnapshots(dbPath: string): Snapshot[] {
  const dir = snapshotDir(dbPath);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isSnapshotName(dbPath, entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse()
    .map((name) => ({ name, bytes: fs.statSync(path.join(dir, name)).size, createdLabel: label(name) }));
}

export type SnapshotResult = { ok: true; snapshot: Snapshot; items: number; prices: number } | { ok: false; error: string };

/** 지금 DB의 일관된 사본을 만든다(WAL에만 있는 내용도 포함). 만든 뒤 열어서 온전한지 확인한다. */
export function createSnapshot(sqlite: Database.Database, dbPath: string, now: Date = new Date()): SnapshotResult {
  const dir = snapshotDir(dbPath);
  const name = `${prefix(dbPath)}-${stamp(now)}.db`;
  const file = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const staging = fs.mkdtempSync(path.join(dir, ".snapshot-"));
    try {
      const copy = path.join(staging, name);
      // 개인 폴더에서 완성된 단일 파일만 공개한다. 최종 파일 이름은 기존 사본과 겹칠 수 있다.
      sqlite.prepare("VACUUM INTO ?").run(copy);
      fs.chmodSync(copy, 0o600);
      // 복구할 수 있는지와 별도로, 문제를 고치기 전 보관할 사본은 만들 수 있다.
      const check = validateBackup(copy, { archiveOnly: true });
      if (!check.ok) return check;
      const bytes = fs.statSync(copy).size;
      fs.linkSync(copy, file);
      return { ...check, snapshot: { name, bytes, createdLabel: label(name) } };
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return { ok: false, error: "방금 만든 사본과 이름이 같습니다. 잠시 뒤에 다시 해 주세요." };
    }
    return { ok: false, error: `사본을 만들 수 없습니다(${error instanceof Error ? error.message : String(error)}).` };
  }
}

/** 사본 파일의 전체 경로. 형식이 맞지 않거나 없는 이름이면 null. */
export function snapshotPath(dbPath: string, name: string): string | null {
  if (!isSnapshotName(dbPath, name)) return null;
  const file = path.join(snapshotDir(dbPath), name);
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

export function deleteSnapshot(dbPath: string, name: string): boolean {
  const file = snapshotPath(dbPath, name);
  if (!file) return false;
  fs.rmSync(file);
  // 사본을 다른 프로그램으로 열어 봤다면 보조 파일이 남아 있을 수 있다. 함께 지운다.
  for (const x of ["-wal", "-shm"]) fs.rmSync(`${file}${x}`, { force: true });
  return true;
}
