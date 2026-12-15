import { open } from "node:fs/promises";
import { Readable } from "node:stream";

/** 완성된 SQLite 파일에서만 읽는다. 열린 파일의 길이를 쓰므로 다운로드 도중 사본을 지워도 내용과 헤더가 일치한다. */
export async function streamBackupFile(file: string, name: string, signal: AbortSignal, onClose?: () => void) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    signal.throwIfAborted();
    const stream = handle.createReadStream({ signal });
    if (onClose) stream.once("close", onClose);
    // 웹 스트림의 대기열도 한 청크로 제한해 느린 다운로드가 파일 전체를 미리 읽지 않게 한다.
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } });
    return new Response(body as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "application/vnd.sqlite3",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Content-Length": String(size),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    await handle.close();
    throw error;
  }
}
