import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as client from "@/lib/db/client";
import { items } from "@/lib/db/schema";
import { listPrices, setImportTokenHash } from "@/lib/db/repo";
import { listImportEvents } from "@/lib/import/events";
import { importRecords } from "@/lib/import/records";
import { generateImportToken } from "@/lib/import/access";
import { GET } from "@/app/api/import/items/route";
import { POST } from "@/app/api/import/prices/route";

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
    targetRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
  }] });
});

const records = ["A", "B"].map(external_id => ({
  price_type: "ASKING", amount: 15000, source_name: "장터", external_id, checked_date: "2026-01-01", components_match: "YES",
}));

it("검색 뒤 구성품만 바뀌어도 전송한 모든 행을 보류하고 새로 확인한 자료만 저장한다", async () => {
  const { db } = connection;
  const { id: itemId } = db.insert(items).values({
    category: "CONSOLE", name: "기기", condition: "GOOD", components: "충전기", memo: "보관함",
  }).returning().get();
  const list = await request("q=" + encodeURIComponent("기기")).json();
  const targetRevision = list.items[0].targetRevision;
  expect(JSON.stringify(list)).not.toMatch(/충전기|보관함/);
  expect((await request(`id=${itemId}`).json()).items[0].targetRevision).toBe(targetRevision);
  db.update(items).set({ components: "본체만" }).run();
  const response = await POST(new Request("http://127.0.0.1:3000/api/import/prices", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ itemId, targetRevision, records }),
  }));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: "ITEM_CHANGED", error: expect.any(String) });
  expect(listPrices(db, itemId)).toEqual([]);
  expect(listImportEvents(db)[0]).toMatchObject({ itemId, status: 409, outcome: "ITEM_CHANGED" });
  const latest = (await request(`id=${itemId}`).json()).items[0].targetRevision;
  expect(latest).not.toBe(targetRevision);
  db.update(items).set({ memo: "서랍", status: "LISTED", purchaseAmount: 45000 }).run();
  const reviewed = records.map(row => ({ ...row, components_match: "NO" }));
  const out = importRecords(db, { itemId, targetRevision: latest, records: reviewed }, "EXTERNAL", "2026-01-02");
  expect(out).toMatchObject({ ok: true, imported: 2 });
  expect(listPrices(db, itemId).map(row => row.componentsMatch)).toEqual(["NO", "NO"]);
});

it("형식이 잘못되거나 다른 물건의 확인값인 경우 저장하지 않고, 확인값을 생략한 기존 요청은 지원한다", async () => {
  const { db } = connection;
  const row = { category: "CONSOLE", name: "같은 이름", condition: "GOOD" } as const;
  const [a, b] = db.insert(items).values([row, row]).returning().all();
  const targetRevision = (await request(`id=${a!.id}`).json()).items[0].targetRevision;
  const save = (extra: Record<string, unknown>) => importRecords(db, { itemId: b!.id, records, ...extra }, "CLIP", "2026-01-02");
  for (const value of ["", null, 1, {}, "a".repeat(63), "Z".repeat(64)]) {
    expect(save({ targetRevision: value })).toMatchObject({ ok: false, status: 400 });
  }
  expect(save({ targetRevision })).toMatchObject({ ok: false, status: 409, code: "ITEM_CHANGED" });
  expect(listPrices(db, b!.id)).toEqual([]);
  expect(save({})).toMatchObject({ ok: true, imported: 2 });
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
