import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppError, importOne } from "../src/api";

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
