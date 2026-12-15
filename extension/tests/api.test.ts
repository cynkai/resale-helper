import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppError, importOne, searchItems } from "../src/api";

const request = vi.fn<typeof fetch>();
beforeEach(() => { request.mockReset(); vi.stubGlobal("fetch", request); });
afterEach(() => vi.unstubAllGlobals());

it.each([
  null,
  {},
  { imported: 1, rejected: 0, results: [{ index: 0, ok: "yes", id: 12 }] },
  { imported: 1, rejected: 0, results: [{ index: 0, ok: true }] },
  { imported: 1, rejected: 0, results: [{ index: 1, ok: true, id: 12 }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: true, id: 12 }] },
  { imported: 1, rejected: 0, error: "import failed", results: [{ index: 0, ok: true, id: 12 }] },
  { imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12, error: "invalid row" }] },
  { imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12, duplicateOf: 13 }] },
  { imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12, changed: false }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false, id: 12, error: "duplicate", duplicateOf: 13 }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "duplicate", duplicateOf: -1 }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "duplicate", changed: true }] },
  { imported: 2, rejected: 0, results: [{ index: 0, ok: true, id: 12 }, { index: 1, ok: true, id: 13 }] },
])("rejects an ambiguous single-record response: %j", async (body) => {
  // Given
  request.mockResolvedValueOnce(Response.json(body));
  // When
  const result = importOne("fixture", 7, {});
  // Then
  await expect(result).rejects.toMatchObject({ name: "SaveOutcomeUnknown" });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([200, 500, 502, 302])("treats an unreadable or uncertain HTTP %s as unknown", async (status) => {
  // Given
  request.mockResolvedValueOnce(new Response("not JSON", { status }));
  // When / Then
  await expect(importOne("fixture", 7, {})).rejects.toMatchObject({ name: "SaveOutcomeUnknown" });
});

it("treats a lost response as unknown without retrying the POST", async () => {
  // Given
  request.mockRejectedValueOnce(new TypeError("response lost"));
  // When / Then
  await expect(importOne("fixture", 7, {})).rejects.toMatchObject({ name: "SaveOutcomeUnknown" });
  expect(request).toHaveBeenCalledTimes(1);
});

it("does not follow redirects on the write request", async () => {
  // Given
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  // When
  await importOne("fixture", 7, {});
  // Then
  expect(request.mock.calls[0]?.[1]?.redirect).toBe("error");
});

it.each([400, 401, 403, 404, 413, 415, 429])("preserves the explicit HTTP %s rejection", async (status) => {
  // Given
  request.mockResolvedValueOnce(Response.json({ error: "rejected" }, { status }));
  // When / Then
  await expect(importOne("fixture", 7, {})).rejects.toEqual(new AppError("rejected"));
});

it.each([
  { imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "invalid" }] },
  { imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "duplicate", duplicateOf: 12, changed: false }] },
])("accepts the native single-record result: %j", async (body) => {
  // Given
  request.mockResolvedValueOnce(Response.json(body));
  // When / Then
  await expect(importOne("fixture", 7, {})).resolves.toEqual(body.results[0]);
});


it.each(["", 42, "z".repeat(64), null])("잘못된 대상 확인값 %j을 확인값 없는 검색으로 처리하지 않는다", async targetRevision => {
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 7, name: "기기", targetRevision }] }));
  await expect(searchItems("fixture", "#7")).rejects.toThrow("목록 응답");
});

it("물건 변경과 저장 성공이 함께 보고되면 자동으로 재선택을 유도하지 않는다", async () => {
  request.mockResolvedValueOnce(Response.json({ code: "ITEM_CHANGED", imported: 1 }, { status: 409 }));
  await expect(importOne("fixture", 7, {})).rejects.toMatchObject({ name: "SaveOutcomeUnknown" });
});

it("번호 검색은 전용 조회로 보내며 일치하는 한 물건만 반환한다", async () => {
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 7, name: "같은 게임기", identifier: null }] }));
  await expect(searchItems("fixture", " #007 ")).resolves.toEqual([{ id: 7, name: "같은 게임기", identifier: null }]);
  expect(request.mock.calls[0]?.[0]).toBe("http://127.0.0.1:3000/api/import/items?id=7");
});

it.each([[[8]], [[7, 8]]])("이전 앱이 번호 조회 대신 다른 물건 목록 %j을 반환하면 선택하게 하지 않는다", async ids => {
  request.mockResolvedValueOnce(Response.json({ items: ids.map(id => ({ id, name: "같은 게임기", identifier: null })) }));
  await expect(searchItems("fixture", "#7")).rejects.toThrow("번호 조회");
});

it("번호를 찾지 못한 빈 응답과 일반 이름 검색을 지원한다", async () => {
  request.mockResolvedValueOnce(Response.json({ items: [] }));
  await expect(searchItems("fixture", "#7")).resolves.toEqual([]);
  request.mockResolvedValueOnce(Response.json({ items: [] }));
  await expect(searchItems("fixture", "라벨 #7")).resolves.toEqual([]);
  expect(request.mock.calls[1]?.[0]).toBe("http://127.0.0.1:3000/api/import/items?q=" + encodeURIComponent("라벨 #7"));
});

it.each(["#0", "#1000000000000"])("잘못된 번호 %s는 요청하기 전에 알린다", async query => {
  await expect(searchItems("fixture", query)).rejects.toThrow("물건 번호");
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { error: "물건을 찾을 수 없습니다.", code: "ITEM_NOT_FOUND" },
  { error: "물건을 찾을 수 없습니다." },
])("recognizes a confirmed missing destination: %j", async body => {
  request.mockResolvedValueOnce(Response.json(body, { status: 404 }));
  await expect(importOne("fixture", 7, {})).rejects.toMatchObject({ name: "MissingImportTarget" });
});

it.each([
  { imported: 1 },
  { rejected: 1 },
  { results: [{ index: 0, ok: true, id: 12 }] },
  { results: null },
])("keeps contradictory missing-destination replies uncertain: %j", async extra => {
  request.mockResolvedValueOnce(Response.json({ error: "물건을 찾을 수 없습니다.", code: "ITEM_NOT_FOUND", ...extra }, { status: 404 }));
  await expect(importOne("fixture", 7, {})).rejects.toMatchObject({ name: "SaveOutcomeUnknown" });
});
