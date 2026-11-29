// 복구는 반드시 앱(pnpm dev / pnpm start)을 끈 뒤 실행하세요.
import { restoreBackup, validateBackup } from "../src/lib/db/backup";
import { resolveCliDbPath } from "./db-path";

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args[0] === "--check";
  const source = args[checkOnly ? 1 : 0];
  if (args.length !== (checkOnly ? 2 : 1) || !source || source.startsWith("-")) {
    console.error("사용법: pnpm db:restore [--check] <백업 파일 경로>");
    process.exitCode = 1;
    return;
  }
  if (checkOnly) {
    const check = validateBackup(source);
    if (!check.ok) {
      console.error(`백업을 확인할 수 없습니다: ${check.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(`백업을 확인했습니다: ${source} (실제 물건 ${check.items}개, 실제 가격 자료 ${check.prices}건, 휴지통 포함)`);
    return;
  }
  const target = resolveCliDbPath();
  const r = await restoreBackup(source, target);
  if (!r.ok) {
    console.error(`복구하지 않았습니다: ${r.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`복구했습니다: ${target} (실제 물건 ${r.items}개, 실제 가격 자료 ${r.prices}건)`);
  if (r.safetyCopy) console.log(`복구 전 DB는 여기에 남겨 두었습니다: ${r.safetyCopy}`);
}

void main().catch((error: unknown) => {
  console.error(`복구하지 않았습니다: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
