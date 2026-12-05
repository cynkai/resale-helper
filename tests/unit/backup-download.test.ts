import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb } from "@/lib/db/client";
import { createSnapshot } from "@/lib/db/snapshots";
import { GET as downloadLive } from "@/app/api/backup/route";
import { GET as downloadSnapshot } from "@/app/api/backup/snapshots/[name]/route";

let directory: string;
let file: string;
let connection: ReturnType<typeof openDb>;

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/db/client")>(),
  resolveDbPath: () => file,
  getSqlite: () => connection.sqlite,
}));

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "backup-download-test-"));
  file = path.join(directory, "library.db");
  connection = openDb(file);
  connection.sqlite.pragma("wal_autocheckpoint = 0");
  connection.sqlite.exec("CREATE TABLE download_fixture (payload BLOB); INSERT INTO download_fixture VALUES (zeroblob(4194304))");
});
afterEach(async () => {
  connection.close();
  vi.unstubAllEnvs();
  await fs.rm(directory, { recursive: true, force: true });
});

const request = () => new Request("http://localhost/api/backup");

it.each(["live", "snapshot"] as const)("streams %s backups in chunks and preserves the committed WAL contents", async (source) => {
  let response: Response;
  if (source === "live") {
    response = await downloadLive(request());
  } else {
    const snapshot = createSnapshot(connection.sqlite, file);
    if (!snapshot.ok) throw new Error(snapshot.error);
    response = await downloadSnapshot(request(), { params: Promise.resolve({ name: snapshot.snapshot.name }) });
  }
  connection.sqlite.exec("INSERT INTO download_fixture VALUES (zeroblob(1))");
  const reader = response.body!.getReader();
  const chunks: Buffer[] = [];
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    chunks.push(Buffer.from(chunk.value));
  }
  expect(chunks.length).toBeGreaterThan(1);
  const bytes = Buffer.concat(chunks);
  expect(bytes.length).toBe(Number(response.headers.get("content-length")));
  const downloadedFile = path.join(directory, "downloaded.db");
  await fs.writeFile(downloadedFile, bytes);
  const restored = new Database(downloadedFile, { readonly: true });
  try {
    expect(restored.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(restored.prepare("SELECT count(*) FROM download_fixture").pluck().get()).toBe(1);
    expect(restored.prepare("SELECT length(payload) FROM download_fixture").pluck().get()).toBe(4194304);
  } finally {
    restored.close();
  }
});

it.each(["cancel", "abort", "finish"] as const)("removes only the temporary download after %s", async (operation) => {
  const scratch = path.join(directory, "downloads");
  await fs.mkdir(scratch);
  for (const variable of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(variable, scratch);
  const controller = new AbortController();
  const response = await downloadLive(new Request(request(), { signal: controller.signal }));
  if (operation === "finish") {
    await response.arrayBuffer();
  } else {
    const reader = response.body!.getReader();
    await reader.read();
    if (operation === "cancel") await reader.cancel();
    else {
      controller.abort();
      await expect(reader.closed).rejects.toThrow();
    }
  }
  await expect.poll(() => fs.readdir(scratch)).toEqual([]);
  expect(connection.sqlite.prepare("SELECT count(*) FROM download_fixture").pluck().get()).toBe(1);
});
