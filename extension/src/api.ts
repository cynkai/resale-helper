// 로컬 앱(얼마에 팔까)과만 통신한다. 매물 사이트로는 어떤 요청도 보내지 않는다.
import { CONDITIONS, ITEM_STATUSES, type Condition, type ItemStatus } from "../../src/lib/domain/types";
import { isTargetRevision } from "./suggest";

export const APP_ORIGIN = "http://127.0.0.1:3000";

export type AppItem = { id: number; name: string; identifier: string | null; condition?: Condition; status?: ItemStatus; targetRevision?: string };
export type RowResult =
  | { readonly index: 0; readonly ok: true; readonly id: number }
  | { readonly index: 0; readonly ok: false; readonly error: string; readonly duplicateOf?: number; readonly changed?: boolean };

/** 이미 저장된 자료를 고치는 앱 화면 주소. 번호는 앱이 돌려준 정수만 쓴다. */
export function editUrl(itemId: number, priceId: number): string | null {
  if (!Number.isSafeInteger(itemId) || !Number.isSafeInteger(priceId) || itemId <= 0 || priceId <= 0) return null;
  return `${APP_ORIGIN}/items/${itemId}/prices/${priceId}/edit`;
}

export class AppError extends Error {}

export class MissingImportTarget extends AppError {
  readonly name = "MissingImportTarget";
  constructor() {
    super("연결할 물건을 찾을 수 없어 저장하지 않았습니다. 입력한 가격 자료는 남아 있습니다. 다른 물건을 찾거나 앱에서 물건을 복원한 뒤 다시 골라 주세요.");
  }
}

export class ChangedImportTarget extends AppError {
  constructor() {
    super("물건 정보가 바뀌어 저장하지 않았습니다. 가격 자료는 남아 있습니다. 물건을 다시 찾아 고른 뒤 구성품을 확인해 주세요.");
  }
}

export class SaveOutcomeUnknown extends AppError {
  readonly name = "SaveOutcomeUnknown";
  constructor() {
    super("저장 여부를 확인하지 못했습니다. 이미 저장되었을 수 있습니다. 앱에서 이 물건의 자료를 먼저 확인하고, 없을 때만 다시 확인 표시 후 저장해 주세요.");
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseImportResult(body: unknown): RowResult {
  if (!isObject(body) || body.error != null || !Array.isArray(body.results) || body.results.length !== 1) throw new SaveOutcomeUnknown();
  const row: unknown = body.results[0];
  if (!isObject(row) || row.index !== 0) throw new SaveOutcomeUnknown();
  if (row.ok === true && isId(row.id) && body.imported === 1 && body.rejected === 0) {
    if (row.error != null || row.duplicateOf != null || row.changed != null) throw new SaveOutcomeUnknown();
    return { index: 0, ok: true, id: row.id };
  }
  if (row.ok === false && row.id == null && typeof row.error === "string" && row.error.trim() && body.imported === 0 && body.rejected === 1
    && (row.duplicateOf === undefined || isId(row.duplicateOf))
    && (row.changed === undefined || (typeof row.changed === "boolean" && isId(row.duplicateOf)))) {
    return { index: 0, ok: false, error: row.error,
      ...(row.duplicateOf === undefined ? {} : { duplicateOf: row.duplicateOf }),
      ...(row.changed === undefined ? {} : { changed: row.changed }),
    };
  }
  throw new SaveOutcomeUnknown();
}

async function call(path: string, token: string, init: RequestInit = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${APP_ORIGIN}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    if (init.method === "POST") throw new SaveOutcomeUnknown();
    throw new AppError("앱에 연결하지 못했습니다. '얼마에 팔까'가 http://127.0.0.1:3000 에서 실행 중인지 확인해 주세요.");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // 본문이 JSON이 아니면 상태 코드만으로 안내한다.
  }
  if (!res.ok) {
    if (init.method === "POST" && (res.status < 400 || res.status >= 500)) throw new SaveOutcomeUnknown();
    if (init.method === "POST" && isObject(body)) {
      const missing = res.status === 404 && (body.code === "ITEM_NOT_FOUND" || (body.code === undefined && body.error === "물건을 찾을 수 없습니다."));
      const changed = res.status === 409 && body.code === "ITEM_CHANGED";
      if (missing || changed) {
        const { imported = 0, rejected = 0, results = [] } = body;
        if (imported !== 0 || rejected !== 0 || !Array.isArray(results) || results.length > 0) throw new SaveOutcomeUnknown();
        throw changed ? new ChangedImportTarget() : new MissingImportTarget();
      }
    }
    const msg = typeof body === "object" && body !== null && "error" in body ? String((body as { error: unknown }).error) : `요청이 거부되었습니다(${res.status}).`;
    throw new AppError(msg);
  }
  return body;
}

export async function searchItems(token: string, q: string): Promise<AppItem[]> {
  const digits = /^#(\d+)$/.exec(q.trim())?.[1];
  const id = digits === undefined ? null : Number(digits);
  if (digits !== undefined && (digits.length > 12 || id === 0)) throw new AppError("물건 번호는 # 뒤에 1~12자리 양의 정수로 입력해 주세요.");
  const query = id === null ? `q=${encodeURIComponent(q)}` : `id=${id}`;
  const body = await call(`/api/import/items?${query}`, token);
  const invalid = "앱의 물건 목록 응답을 확인할 수 없습니다. 다시 찾아 주세요.";
  if (!isObject(body) || !Array.isArray(body.items)) throw new AppError(invalid);
  const rows = body.items;
  const seen = new Set<number>();
  return rows.map((item: unknown) => {
    if (!isObject(item) || !isId(item.id) || seen.has(item.id) || typeof item.name !== "string" || !item.name.trim()
      || (item.identifier != null && typeof item.identifier !== "string")) throw new AppError(invalid);
    if (item.targetRevision !== undefined && !isTargetRevision(item.targetRevision)) throw new AppError(invalid);
    if (id !== null && (item.id !== id || rows.length !== 1)) {
      throw new AppError("앱의 번호 조회 응답을 확인할 수 없습니다. 앱을 최신 버전으로 업데이트한 뒤 다시 찾아 주세요.");
    }
    seen.add(item.id);
    return {
      id: item.id, name: item.name, identifier: item.identifier ?? null,
      targetRevision: item.targetRevision,
      status: ITEM_STATUSES.find(value => value === item.status),
      condition: CONDITIONS.find(value => value === item.condition),
    };
  });
}

export async function importOne(token: string, itemId: number, record: Record<string, string>, targetRevision?: string): Promise<RowResult> {
  const body = await call("/api/import/prices", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ itemId, targetRevision, records: [record] }),
  });
  return parseImportResult(body);
}
