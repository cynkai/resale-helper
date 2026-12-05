import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getSqlite } from "@/lib/db/client";
import { streamBackupFile } from "@/lib/db/backup-download";
import { todayYmd } from "@/lib/today";

// WAL에만 있는 변경도 포함하는 일관된 사본을 만든 뒤 보낸다. 실제·데모 자료가 모두 들어 있다.
export async function GET(request: Request) {
  const { signal } = request;
  signal.throwIfAborted();
  const dir = await mkdtemp(path.join(os.tmpdir(), "resale-backup-"));
  const file = path.join(dir, "backup.db");
  const removeCopy = () => rm(dir, { recursive: true, force: true, maxRetries: 3 });
  try {
    const backup = await getSqlite().backup(file, {
      progress: () => {
        signal.throwIfAborted();
        return 100;
      },
    });
    if (!backup.totalPages) throw new Error("백업에 복사된 페이지가 없습니다.");
    return await streamBackupFile(file, `resale-backup-${todayYmd()}.db`, signal, () => {
      void removeCopy().catch((error: unknown) => console.error("임시 백업 파일 정리 실패", error));
    });
  } catch (error) {
    await removeCopy();
    throw error;
  }
}
