import { resolveDbPath } from "@/lib/db/client";
import { streamBackupFile } from "@/lib/db/backup-download";
import { snapshotPath } from "@/lib/db/snapshots";

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const file = snapshotPath(resolveDbPath(), name);
  if (file) {
    try {
      return await streamBackupFile(file, name, req.signal);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  return new Response("사본을 찾을 수 없습니다.", { status: 404 });
}
