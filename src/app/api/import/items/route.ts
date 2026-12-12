import { getDb } from "@/lib/db/client";
import { listImportTargets } from "@/lib/db/repo";
import { checkAccess, json, logImport, preflight } from "@/lib/import/http";

// 가져오기 대상 물건을 고르기 위한 목록. 가져오기 API와 같은 토큰·Origin 검사를 거치고,
// 실제 모드 물건만 돌려준다(가격·메모 등은 돌려주지 않는다).
export function GET(req: Request) {
  const a = checkAccess(req, "items");
  if ("response" in a) return a.response;
  const params = new URL(req.url).searchParams;
  const id = params.get("id");
  if (id !== null && (params.getAll("id").length !== 1 || params.has("q") || !/^\d{1,12}$/.test(id) || Number(id) <= 0)) {
    logImport({ endpoint: "items", outcome: "BAD_REQUEST", status: 400, route: a.access.route, origin: req.headers.get("origin") });
    return json({ error: "물건 번호는 1~12자리 양의 정수 하나로 입력하고, 검색어와 따로 조회해 주세요." }, 400, a.access.corsOrigin);
  }
  const q = (params.get("q") ?? "").trim();
  if (q.normalize("NFC").length > 100) {
    logImport({ endpoint: "items", outcome: "BAD_REQUEST", status: 400, route: a.access.route, origin: req.headers.get("origin") });
    return json({ error: "내 물건 검색어는 100자까지 입력해 주세요." }, 400, a.access.corsOrigin);
  }
  logImport({ endpoint: "items", outcome: "OK", status: 200, route: a.access.route, origin: req.headers.get("origin") });
  const items = listImportTargets(getDb(), id === null ? q : Number(id));
  return json({ items }, 200, a.access.corsOrigin);
}

export function OPTIONS(req: Request) {
  return preflight(req);
}
