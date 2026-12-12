import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as client from "@/lib/db/client";
import { items } from "@/lib/db/schema";
import { setImportTokenHash } from "@/lib/db/repo";
import { generateImportToken } from "@/lib/import/access";
import { GET } from "@/app/api/import/items/route";

let connection: ReturnType<typeof client.openDb>;
let token: string;
beforeEach(() => {
  connection = client.openDb(":memory:");
  vi.spyOn(client, "getDb").mockReturnValue(connection.db);
  const auth = generateImportToken();
  token = auth.token;
  setImportTokenHash(connection.db, auth.hash);
});
afterEach(() => { vi.restoreAllMocks(); connection.close(); });

function request(query: string, authenticated = true) {
  return GET(new Request(`http://127.0.0.1:3000/api/import/items?${query}`, {
    headers: authenticated ? { authorization: `Bearer ${token}` } : {},
  }));
}

it("같은 이름의 최근 50건에 없는 물건도 번호로 정확히 조회한다", async () => {
  const rows = connection.db.insert(items).values(Array.from({ length: 51 }, () => ({
    category: "CONSOLE" as const, name: "같은 게임기", identifier: "HEG-001", condition: "GOOD" as const,
  }))).returning().all();
  const first = rows[0]!;
  const normal = await request(`q=${encodeURIComponent(first.name)}`).json();
  expect(normal.items).toHaveLength(50);
  expect(normal.items.some((row: { id: number }) => row.id === first.id)).toBe(false);
  expect(await request(`id=${first.id}`).json()).toEqual({ items: [{
    id: first.id, name: first.name, identifier: "HEG-001", category: "CONSOLE", condition: "GOOD", status: "OWNED",
  }] });
});

it("번호로 조회해도 실제 모드의 살아 있는 물건만 반환하고 인증이 필요하다", async () => {
  const rows = connection.db.insert(items).values([
    { category: "CONSOLE", name: "실제", condition: "GOOD" },
    { category: "CONSOLE", name: "데모", condition: "GOOD", isDemo: true },
    { category: "CONSOLE", name: "휴지통", condition: "GOOD", deletedAt: "2026-01-01" },
  ]).returning().all();
  for (const id of [rows[1]!.id, rows[2]!.id, 999]) expect(await request(`id=${id}`).json()).toEqual({ items: [] });
  expect(request(`id=${rows[0]!.id}`, false).status).toBe(401);
});

it.each(["id=", "id=0", "id=-1", "id=1.5", "id=1e2", "id=%201", "id=1000000000000", "id=1&id=2", "id=1&q=game"])(
  "모호하거나 잘못된 물건 번호 %s는 목록으로 대체하지 않는다", async query => {
    const response = request(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.any(String) });
  },
);

it("기존 q 검색의 #번호는 이름에 든 글자로 계속 찾는다", async () => {
  const row = connection.db.insert(items).values({ category: "CONSOLE", name: "라벨 #123", condition: "GOOD" }).returning().get();
  expect(await request("q=%23123").json()).toMatchObject({ items: [{ id: row.id }] });
});

it("한글 조합 방식이 달라도 저장된 원래 이름을 반환하고 검색 기호는 글자로 취급한다", async () => {
  const label = "탐색!%_ 키보드";
  const rows = connection.db.insert(items).values([
    { category: "CONSOLE", name: label.normalize("NFD"), condition: "GOOD" },
    { category: "CONSOLE", name: label, condition: "GOOD" },
    { category: "CONSOLE", name: "탐색!AA 키보드", condition: "GOOD" },
    { category: "CONSOLE", name: label, condition: "GOOD", isDemo: true },
  ]).returning().all();
  for (const query of [label, label.normalize("NFD")]) {
    const response = request(new URLSearchParams({ q: query }).toString());
    expect(response.status).toBe(200);
    expect((await response.json()).items.map((item: { name: string }) => item.name)).toEqual([rows[1]!.name, rows[0]!.name]);
  }
});

it("한글 검색어가 길어도 조합 후 마지막 글자까지 구분하며 제한을 넘으면 알린다", async () => {
  const prefix = "각".repeat(99);
  connection.db.insert(items).values(["가", "나"].map(end => ({
    category: "CONSOLE" as const, name: prefix + end, condition: "GOOD" as const,
  }))).run();
  const search = (q: string) => request(new URLSearchParams({ q }).toString());
  const exact = search((prefix + "나").normalize("NFD"));
  expect(exact.status).toBe(200);
  expect((await exact.json()).items).toMatchObject([{ name: prefix + "나" }]);
  expect(search(prefix + "가나").status).toBe(400);
});
