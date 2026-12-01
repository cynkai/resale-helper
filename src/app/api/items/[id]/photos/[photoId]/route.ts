import { getDb } from "@/lib/db/client";
import { getPhotoContent } from "@/lib/db/photos";
import { isDemoMode } from "@/lib/mode";

// 물건 사진. 현재 모드의 살아 있는 물건에 딸린 사진만 내준다(휴지통·다른 모드의 물건은 404).
// 다른 웹사이트에서 온 요청은 프록시가 먼저 거절하고, 응답에는 Cross-Origin-Resource-Policy: same-origin이 붙는다.
// 저장된 사진은 서버가 다시 인코딩한 JPEG뿐이므로 형식은 항상 image/jpeg다.
export async function GET(req: Request, { params }: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await params;
  const query = new URL(req.url).searchParams;
  const variant = query.get("size") === "thumb" ? "thumb" : "full";
  const download = query.get("download") === "1";
  const photo =
    /^\d{1,12}$/.test(id) && /^\d{1,12}$/.test(photoId)
      ? getPhotoContent(getDb(), await isDemoMode(), Number(id), Number(photoId), variant)
      : undefined;
  if (!photo) {
    return new Response("사진을 찾을 수 없습니다.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  // 같은 주소라도 모드·휴지통에 따라 내줄지가 달라지므로 매번 서버에 확인하게 하고(no-cache), 바뀌지 않았으면 304로 답한다.
  const etag = `"${photo.sha256.slice(0, 32)}-${variant}"`;
  const headers: Record<string, string> = { ETag: etag, "Cache-Control": "private, no-cache" };
  const ifNoneMatch = req.headers.get("if-none-match");
  if (!download && ifNoneMatch?.split(",").some((tag) => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      ...headers,
      "Content-Type": "image/jpeg",
      "Content-Length": String(photo.bytes.length),
      "Content-Disposition": download ? `attachment; filename="item-${id}-photo-${photoId}.jpg"` : "inline",
    },
  });
}
