import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = process.cwd();
const loader = createRequire(import.meta.url).resolve("tsx");
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "resale-cli-"));
  fs.symlinkSync(path.join(root, "drizzle"), path.join(dir, "drizzle"), "dir");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(script: string, env: Record<string, string> = {}, args: string[] = []) {
  // 실제 셸처럼 NODE_ENV 없이 시작하는 경우도 독립된 프로세스에서 확인한다.
  const shellEnv: NodeJS.ProcessEnv = Object.create(null);
  Object.assign(shellEnv, { PATH: process.env.PATH }, env);
  const result = spawnSync(process.execPath, ["--import", loader, path.join(root, "scripts", script), ...args], {
    cwd: dir,
    env: shellEnv,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

describe("DB 명령의 경로 선택", () => {
  it("앱처럼 .env.local의 경로와 변수 확장을 사용하고 셸의 DATABASE_PATH를 우선한다", () => {
    fs.writeFileSync(path.join(dir, ".env"), "DATABASE_PATH=unused.db\n");
    fs.writeFileSync(path.join(dir, ".env.local"), 'FOLDER="내 자료"\nDATABASE_PATH="$FOLDER/로컬.db"\n');
    const migrated = run("migrate.ts");
    expect(migrated.status, migrated.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "내 자료", "로컬.db"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "unused.db"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "data"))).toBe(false);

    const seeded = run("seed-demo.ts", { DATABASE_PATH: "별도.db" });
    expect(seeded.status, seeded.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "별도.db"))).toBe(true);
  });

  it("개발용과 운영용 경로가 다르면 대상을 지정할 때까지 복구하지 않고 --check는 실행한다", () => {
    fs.writeFileSync(path.join(dir, ".env"), 'DATABASE_PATH="$NODE_ENV.db"\n');
    const source = path.join(dir, "백업.db");
    expect(run("migrate.ts", { DATABASE_PATH: source }).status).toBe(0);
    const ambiguous = run("restore.ts", {}, [source]);
    expect(ambiguous.status).toBe(1);
    expect(ambiguous.stderr).toContain("개발·운영 설정의 DB 경로가 다릅니다");
    const checked = run("restore.ts", {}, ["--check", source]);
    expect(checked.status, checked.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "development.db"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "production.db"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "data"))).toBe(false);

    fs.writeFileSync(path.join(dir, ".env.production.local"), "DATABASE_PATH=운영.db\n");
    const restored = run("restore.ts", { NODE_ENV: "production" }, [source]);
    expect(restored.status, restored.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "운영.db"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "production.db"))).toBe(false);
  });
});
