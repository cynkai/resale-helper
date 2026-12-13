import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { createContext, runInContext } from "node:vm";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const html = readFileSync(path.resolve(import.meta.dirname, "../static/popup.html"), "utf8");
const storage: Record<string, unknown> = {};
const request = vi.fn<typeof fetch>();
const confirmReread = vi.fn<Window["confirm"]>();
const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`);
const radio = () => document.querySelector<HTMLInputElement>('input[name="item"]');
let extractScript = "";

beforeAll(() => {
  const root = path.resolve(import.meta.dirname, "..");
  const output = mkdtempSync(path.join(tmpdir(), "resale-extract-test-"));
  try {
    execFileSync(process.execPath, ["build.mjs", output], { cwd: root });
    extractScript = readFileSync(path.join(output, "extract.js"), "utf8");
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  vi.resetModules();
  request.mockReset();
  confirmReread.mockReset().mockReturnValue(true);
  for (const key of Object.keys(storage)) delete storage[key];
  Object.assign(storage, { importToken: "old", lastItem: { id: 7, label: "이전 기기" } });
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script, link").forEach((node) => node.remove());
  document.body.replaceChildren(template.content);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("confirm", confirmReread);
  vi.stubGlobal("chrome", {
    runtime: { id: "fixture", getManifest: () => ({ version: "0.1.0" }) },
    tabs: { query: async () => [{ id: 1 }] },
    scripting: { executeScript: async () => [{ result: { supported: false, url: "https://example.com/fixture" } }] },
    storage: { local: {
      get: async () => ({ ...storage }),
      set: async (data: Record<string, unknown>) => Object.assign(storage, data),
      remove: async (keys: string[]) => { for (const k of keys) delete storage[k]; },
    } },
  });
  await import("../src/popup");
  button("readPage")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("7"));
  radio()?.click();
});
afterEach(() => vi.unstubAllGlobals());

it("겹친 페이지 읽기가 먼저 완료되어도 마지막 요청의 매물 정보를 유지한다", async () => {
  // Given: 같은 탭의 문서가 바뀌며 두 번 읽고, 첫 주입의 응답은 지연된다.
  const context = createContext({ URL });
  const completions: (() => void)[] = [];
  vi.spyOn(chrome.scripting, "executeScript").mockImplementation((injection) => {
    const result: unknown = runInContext(
      injection.files ? extractScript : `(${injection.func?.toString()})()`, context,
    );
    if (!injection.files) return Promise.resolve([{ frameId: 0, result }]);
    return new Promise((resolve) => {
      completions.push(() => resolve([{ frameId: 0, result }]));
    });
  });
  const first = document.implementation.createHTMLDocument();
  first.head.innerHTML = '<script type="application/ld+json">{"@type":"Product","name":"첫 매물","offers":{"price":1000,"priceCurrency":"KRW"}}</script>';
  Object.assign(context, { document: first, location: { href: "https://fixture.example/items/101" } });

  // When: 이전 응답부터 도착하는 동안 새 매물 읽기가 진행된다.
  button("readPage")?.click();
  await vi.waitFor(() => expect(completions).toHaveLength(1));
  const latest = document.implementation.createHTMLDocument();
  latest.head.innerHTML = '<script type="application/ld+json">{"@type":"Product","name":"마지막 매물","offers":{"price":2000,"priceCurrency":"KRW"}}</script>';
  Object.assign(context, { document: latest, location: { href: "https://fixture.example/items/202" } });
  button("readPage")?.click();
  await vi.waitFor(() => expect(completions).toHaveLength(2));
  completions[0]?.();
  await setImmediate();
  completions[1]?.();

  // Then: 마지막 클릭의 문서만 미리보기에 남고 자동 저장되지 않는다.
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>("#amount")?.value).toBe("2000"));
  expect(document.querySelector<HTMLInputElement>("#sourceUrl")?.value).toBe("https://fixture.example/items/202");
  expect(document.querySelector<HTMLInputElement>("#memo")?.value).toBe("마지막 매물");
  expect(request).not.toHaveBeenCalled();
  expect(radio()?.checked).toBe(false);
});

it("새 매물을 읽으면 구성 판단과 물건 선택을 다시 받는다", async () => {
  const match = document.querySelector<HTMLSelectElement>("#componentsMatch");
  const confirmation = document.querySelector<HTMLInputElement>("#confirm");
  if (!match || !confirmation) throw new Error("미리보기 필드 누락");
  match.value = "NO";
  confirmation.checked = true;
  button("readPage")?.click();
  await vi.waitFor(() => expect(radio()?.checked).toBe(false));
  expect(confirmation.checked).toBe(false);
  expect(match.value).toBe("");
});

it.each(["saveToken", "clearToken"])("토큰 변경 후 이전 선택과 늦게 도착한 검색 결과를 버린다 (%s)", async (action) => {
  let finish: (value: Response) => void = () => { throw new Error("검색이 실행되지 않았습니다."); };
  request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const token = document.querySelector<HTMLInputElement>("#token");
  if (!token) throw new Error("토큰 필드 누락");
  token.value = "replacement";
  button(action)?.click();
  await vi.waitFor(() => expect(storage.importToken).toBe(action === "saveToken" ? "replacement" : undefined));
  finish(Response.json({ items: [{ id: 3, name: "늦은 검색", identifier: null }] }));
  await setImmediate();
  expect(radio()).toBeNull();
  expect(storage.lastItem).toBeFalsy();
});

it("새 검색이 실패하면 전에 선택한 물건을 저장 대상으로 남겨두지 않는다", async () => {
  request.mockResolvedValueOnce(Response.json({ error: "검색 실패" }, { status: 503 }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toBe("검색 실패"));
  expect(radio()).toBeNull();
});

it("사용자가 새 검색으로 고른 물건과 다시 확인한 구성만 저장한다", async () => {
  const match = document.querySelector<HTMLSelectElement>("#componentsMatch");
  const confirmation = document.querySelector<HTMLInputElement>("#confirm");
  if (!match || !confirmation) throw new Error("미리보기 필드 누락");
  match.value = "NO";
  confirmation.checked = true;
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 8, name: "새 기기", identifier: null }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("8"));
  radio()?.click();
  for (const [id, value] of [["priceType", "ASKING"], ["amount", "1000"], ["sourceName", "테스트 장터"]] as const) {
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
    if (control) control.value = value;
  }
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  confirmation.checked = true;
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 8, label: "새 기기" }));
  const body = request.mock.calls.at(-1)?.[1]?.body;
  if (typeof body !== "string") throw new Error("저장 요청 본문 누락");
  expect(JSON.parse(body)).toMatchObject({ itemId: 8, records: [{ amount: "1000" }] });
  expect(JSON.parse(body).records[0]).not.toHaveProperty("components_match");
});

it("팝업에 확장 ID와 버전을 보여 준다(문제 제보용)", () => {
  expect(document.getElementById("extId")?.textContent).toBe("fixture");
  expect(document.getElementById("extVersion")?.textContent).toBe("0.1.0");
});

it("같은 모델의 두 물건을 번호와 현재 상태로 구별하고 선택한 물건에만 저장한다", async () => {
  const common = { name: "내 게임기", identifier: "HEG-001", category: "CONSOLE" };
  request.mockResolvedValueOnce(Response.json({ items: [
    { ...common, id: 31, condition: "GOOD", status: "OWNED" },
    { ...common, id: 32, condition: "BROKEN", status: "LISTED" },
  ] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.querySelectorAll("#items label")).toHaveLength(2));
  const labels = [...document.querySelectorAll<HTMLLabelElement>("#items label")];
  expect(labels.map(label => label.textContent)).toEqual([
    "#31 · 내 게임기 (HEG-001) · 보유 중 · 사용감 적음",
    "#32 · 내 게임기 (HEG-001) · 판매 중 · 고장·부품용",
  ]);
  labels[1]?.querySelector("input")?.click();
  prepareSave();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 75 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 32, label: "내 게임기 (HEG-001)" }));
  const body = request.mock.calls.at(-1)?.[1]?.body;
  if (typeof body !== "string") throw new Error("저장 본문 누락");
  expect(JSON.parse(body)).toMatchObject({ itemId: 32, records: [{ amount: "1000" }] });
  expect(JSON.parse(body).records[0]).not.toHaveProperty("condition");
  expect(JSON.parse(body).records[0]).not.toHaveProperty("product_identifier");
  expect(document.querySelector<HTMLAnchorElement>("#message a")?.href).toBe("http://127.0.0.1:3000/items/32#price-75");
  const model = document.querySelector<HTMLInputElement>("#productIdentifier");
  if (!model) throw new Error("매물 모델 입력란 누락");
  model.value = "이전 매물의 모델";
  button("readPage")?.click();
  await vi.waitFor(() => expect(document.querySelector("#items label")?.textContent).toBe("#32 · 내 게임기 (HEG-001) — 지난번에 고른 물건"));
  expect(model.value).toBe("");
});

it("같은 물건 번호가 두 개면 어떤 결과도 선택하게 하지 않는다", async () => {
  const first = { id: 7, name: "게임기", identifier: null };
  request.mockResolvedValueOnce(Response.json({ items: [first, { ...first, name: "다른 게임기" }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("물건 목록 응답"));
  expect(radio()).toBeNull();
});

function prepareSave(): HTMLInputElement {
  for (const [id, value] of [["priceType", "ASKING"], ["amount", "1000"], ["sourceName", "테스트 장터"]] as const) {
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
    if (control) control.value = value;
  }
  const confirmation = document.querySelector<HTMLInputElement>("#confirm");
  if (!confirmation) throw new Error("confirmation missing");
  confirmation.checked = true;
  return confirmation;
}

it.each([
  ["amount", "12,000원", "amount", "12000"],
  ["priceType", "SOLD_LISTING", "price_type", "SOLD_LISTING"],
  ["sourceName", "새 장터", "source_name", "새 장터"],
  ["checkedDate", "2026-01-01", "checked_date", "2026-01-01"],
  ["componentsMatch", "NO", "components_match", "NO"],
  ["bundleType", "BUNDLE", "bundle_type", "BUNDLE"],
  ["productIdentifier", " HEG-002 ", "product_identifier", "HEG-002"],
])("확인 뒤 %s을 수정하면 다시 대조한 값만 저장한다", async (id, updated, key, sent) => {
  // Given
  const confirmation = prepareSave();
  const control = document.getElementById(id);
  if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) throw new Error("미리보기 입력 누락");
  request.mockResolvedValue(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  // When
  control.value = updated;
  control.dispatchEvent(new Event("input", { bubbles: true }));
  button("save")?.click();
  await setImmediate();
  // Then
  expect(confirmation.checked).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(radio()?.checked).toBe(true);
  expect(control.value).toBe(updated);
  confirmation.click();
  button("save")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const body = request.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw new Error("저장 요청 본문 누락");
  expect(JSON.parse(body)).toMatchObject({ itemId: 7, records: [{ [key]: sent }] });
});

it.each(["0", "12,3", "1,000,000,000,001"])("저장할 수 없는 원화 금액 %s는 팝업에서 바로 알려 준다", async (value) => {
  // Given
  prepareSave();
  const input = document.querySelector<HTMLInputElement>("#amount");
  if (!input) throw new Error("가격 입력 누락");
  input.value = value;
  // When
  button("save")?.click();
  await setImmediate();
  // Then
  expect(request).not.toHaveBeenCalled();
  expect(document.getElementById("message")?.textContent).toContain("금액");
});

it.each(["lost response", "contradictory report"])("unconfirmed save outcome (%s) requires a fresh confirmation and links the original item", async cause => {
  // Given
  const confirmation = prepareSave();
  if (cause === "lost response") request.mockRejectedValueOnce(new TypeError("response lost"));
  else request.mockResolvedValueOnce(Response.json({
    imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12, error: "row rejection" }],
  }));
  // When
  button("save")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(button("save")?.disabled).toBe(false));
  // Then
  expect(confirmation.checked).toBe(false);
  expect(document.getElementById("message")?.textContent).toContain("저장 여부를 확인하지 못했습니다");
  expect(document.querySelector<HTMLAnchorElement>("#message a")?.href).toBe("http://127.0.0.1:3000/items/7");
  button("save")?.click();
  await setImmediate();
  expect(request).toHaveBeenCalledTimes(1);
});

it("confirmed server success survives optional last-item storage failure", async () => {
  // Given
  const confirmation = prepareSave();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(new Error("quota"));
  // When
  button("save")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(button("save")?.disabled).toBe(false));
  // Then
  expect(document.getElementById("message")?.className).toBe("ok");
  expect(confirmation.checked).toBe(false);
});

it("holds the save target stable from token lookup through the response and suppresses double submit", async () => {
  // Given
  prepareSave();
  let finish: (response: Response) => void = () => { throw new Error("request missing"); };
  request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  // When
  button("save")?.click();
  // Then
  expect(button("save")?.disabled).toBe(true);
  for (const id of ["setup", "read", "preview"]) expect(document.getElementById(id)?.inert).toBe(true);
  document.getElementById("preview")?.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  finish(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  await vi.waitFor(() => expect(button("save")?.disabled).toBe(false));
  for (const id of ["setup", "read", "preview"]) expect(document.getElementById(id)?.inert).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps duplicate-result navigation to the saved record", async () => {
  // Given
  prepareSave();
  request.mockResolvedValueOnce(Response.json({ imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "duplicate", duplicateOf: 12, changed: true }] }));
  // When
  button("save")?.click();
  // Then
  await vi.waitFor(() => expect(document.querySelector<HTMLAnchorElement>("#message a")?.href).toBe("http://127.0.0.1:3000/items/7/prices/12/edit"));
});

const sourceField = (id: string) => {
  const field = document.getElementById(id);
  if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) return field;
  throw new Error(`미리보기 필드 누락: ${id}`);
};

function changeField(id: string, value: string) {
  const field = sourceField(id);
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

async function readSourceFixture() {
  vi.spyOn(chrome.scripting, "executeScript").mockImplementation(async () => [{ frameId: 0, result: {
    supported: true, clip: { sourceName: "중고나라", externalId: "101", url: "https://web.joongna.com/product/101",
      title: "첫 매물", price: 30000, status: "ON_SALE", problems: [] },
  } }]);
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("externalId").value).toBe("101"));
  radio()?.click();
}

it("묶음 표시는 같은 매물에서 연결할 물건을 다시 찾아도 유지되고 다른 매물로 바꾸면 초기화된다", async () => {
  await readSourceFixture();
  expect(sourceField("bundleType").value).toBe("SINGLE");
  changeField("bundleType", "BUNDLE");
  changeField("sourceUrl", "https://web.joongna.com/product/101?utm_source=test");
  changeField("itemQuery", "#8");
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 8, name: "두 번째 기기" }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("8"));
  radio()?.click();
  expect(sourceField("bundleType").value).toBe("BUNDLE");
  changeField("sourceUrl", "https://web.joongna.com/product/102");
  expect(sourceField("bundleType").value).toBe("SINGLE");
});

it("묶음만 표시한 초안도 재읽기 전에 확인하고 새로 읽은 매물은 단품에서 시작한다", async () => {
  await readSourceFixture();
  changeField("bundleType", "BUNDLE");
  confirmReread.mockReturnValue(false);
  button("readPage")?.click();
  expect(confirmReread).toHaveBeenCalledOnce();
  expect(sourceField("bundleType").value).toBe("BUNDLE");
  confirmReread.mockReturnValue(true);
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("bundleType").value).toBe("SINGLE"));
});

it("주소를 읽을 수 없는 매물은 사용자가 처음 붙여 넣은 URL에도 직접 고른 묶음 표시를 유지한다", async () => {
  vi.spyOn(chrome.scripting, "executeScript").mockImplementation(async () => [{ frameId: 0, result: { supported: false, url: "" } }]);
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("sourceUrl").value).toBe(""));
  changeField("bundleType", "BUNDLE");
  changeField("sourceUrl", "https://example.com/listing/1");
  expect(sourceField("bundleType").value).toBe("BUNDLE");
});

it("원문 주소가 다른 매물이 되면 이전 페이지에서 읽은 값으로 전송할 수 없다", async () => {
  await readSourceFixture();
  changeField("sourceUrl", "https://m.bunjang.co.kr/products/202");
  expect(sourceField("externalId").value).toBe("202");
  expect(sourceField("sourceName").value).toBe("번개장터");
  for (const field of ["amount", "priceType", "memo"]) expect(sourceField(field).value).toBe("");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  button("save")?.click();
  await setImmediate();
  expect(request).not.toHaveBeenCalled();

  changeField("amount", "18000");
  changeField("priceType", "SOLD_LISTING");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 42 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const payload = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(payload.records[0]).toMatchObject({ external_id: "202", source_name: "번개장터", amount: "18000", price_type: "SOLD_LISTING" });
  expect(payload.records[0]).not.toHaveProperty("memo");
});

it("선택 사항인 URL만 비우면 확인한 매물의 값은 유지하고, 다른 URL을 넣으면 새 매물을 확인한다", async () => {
  await readSourceFixture();
  changeField("sourceUrl", "");
  expect(["sourceName", "externalId", "amount", "priceType", "memo"].map(id => sourceField(id).value))
    .toEqual(["중고나라", "101", "30000", "ASKING", "첫 매물"]);
  changeField("sourceUrl", "https://m.bunjang.co.kr/products/202");
  expect(["sourceName", "externalId", "amount"].map(id => sourceField(id).value)).toEqual(["번개장터", "202", ""]);
});

it("같은 매물의 추적 주소는 읽은 값을 유지하고 다른 주소에서는 직접 수정한 값과 빈칸을 보존한다", async () => {
  await readSourceFixture();
  changeField("sourceUrl", "https://web.joongna.com/product/101/?utm_source=fixture#detail");
  expect(["amount", "priceType", "memo", "externalId"].map(id => sourceField(id).value)).toEqual(["30000", "ASKING", "첫 매물", "101"]);
  changeField("sourceName", "직접 확인한 출처");
  changeField("amount", "17000");
  changeField("externalId", "");
  changeField("sourceUrl", "https://m.bunjang.co.kr/products/203");
  expect(["sourceName", "amount", "externalId", "priceType", "memo"].map(id => sourceField(id).value))
    .toEqual(["직접 확인한 출처", "17000", "", "", ""]);

  await readSourceFixture();
  changeField("sourceUrl", "https://fixture.example/item?id=7");
  expect(["sourceName", "externalId", "amount"].map(id => sourceField(id).value)).toEqual(["fixture.example", "", ""]);
});


it("물건 검색이 50건이면 번호 검색 방법을 보여 주고 같은 이름의 오래된 물건을 찾을 수 있다", async () => {
  request.mockResolvedValueOnce(Response.json({ items: Array.from({ length: 50 }, (_, i) => ({ id: i + 2, name: "같은 게임기", identifier: null })) }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("50건"));
  expect(document.getElementById("message")?.textContent).toContain("#물건번호");
  changeField("itemQuery", "#1");
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 1, name: "같은 게임기", identifier: null }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("1"));
  expect(document.querySelectorAll("#items input")).toHaveLength(1);
  expect(radio()?.checked).toBe(false);
  radio()?.click();
  prepareSave();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 20 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 1, label: "같은 게임기" }));
  expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))).toMatchObject({ itemId: 1 });
});

it("없는 번호와 번호 조회를 지원하지 않는 앱의 응답은 다른 물건을 선택하게 하지 않는다", async () => {
  changeField("itemQuery", "#1");
  request.mockResolvedValueOnce(Response.json({ items: [] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("이 번호"));
  expect(radio()).toBeNull();
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 2, name: "다른 물건", identifier: null }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("번호 조회"));
  expect(radio()).toBeNull();
});

it("수정한 초안의 재읽기를 취소하면 입력·선택·확인을 유지하고 페이지를 읽지 않는다", async () => {
  await readSourceFixture();
  changeField("productIdentifier", "HEG-001");
  changeField("condition", "GOOD");
  changeField("componentsMatch", "YES");
  changeField("memo", "충전기 확인함");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  const preview = document.getElementById("preview")!;
  const previous = preview.innerHTML;
  const message = document.getElementById("message")!.textContent;
  const read = vi.spyOn(chrome.scripting, "executeScript");
  const tabs = vi.spyOn(chrome.tabs, "query");
  read.mockClear();
  confirmReread.mockReturnValue(false);
  button("readPage")?.click();
  await setImmediate();
  expect(confirmReread).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
  expect(tabs).not.toHaveBeenCalled();
  expect(preview.hidden).toBe(false);
  expect(preview.innerHTML).toBe(previous);
  expect(["productIdentifier", "condition", "componentsMatch", "memo"].map(id => sourceField(id).value))
    .toEqual(["HEG-001", "GOOD", "YES", "충전기 확인함"]);
  expect(radio()?.checked).toBe(true);
  expect(document.querySelector<HTMLInputElement>("#confirm")?.checked).toBe(true);
  expect(document.getElementById("message")!.textContent).toBe(message);
});

it("재읽기 취소는 진행 중이던 저장 대상 검색 결과도 유지한다", async () => {
  changeField("memo", "검색 중 작성한 메모");
  let finish: (response: Response) => void = () => { throw new Error("검색 요청 없음"); };
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  confirmReread.mockReturnValue(false);
  button("readPage")?.click();
  finish(Response.json({ items: [{ id: 18, name: "새로 찾은 기기", identifier: null }] }));
  await vi.waitFor(() => expect(radio()?.value).toBe("18"));
  expect(sourceField("memo").value).toBe("검색 중 작성한 메모");
});

it("초안을 버리는 데 동의하면 지원하지 않는 페이지도 새 미리보기로 읽는다", async () => {
  await readSourceFixture();
  changeField("productIdentifier", "HEG-001");
  const read = vi.spyOn(chrome.scripting, "executeScript").mockImplementationOnce(async () => [
    { frameId: 0, result: { supported: false, url: "https://example.com/new" } },
  ]);
  read.mockClear();
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("sourceUrl").value).toBe("https://example.com/new"));
  expect(confirmReread).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(sourceField("productIdentifier").value).toBe("");
  expect(radio()?.checked).toBe(false);
});

it("검색어·확인 표시만 바꾸거나 입력을 원래대로 돌리면 재읽기 확인을 요구하지 않는다", async () => {
  await readSourceFixture();
  changeField("memo", "수정");
  changeField("memo", "첫 매물");
  changeField("itemQuery", "#7");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("itemQuery").value).toBe(""));
  expect(confirmReread).not.toHaveBeenCalled();
});

it("수정한 초안을 저장하면 재읽기 확인을 생략하고 저장 뒤 새로 고친 값은 보호한다", async () => {
  await readSourceFixture();
  changeField("productIdentifier", "HEG-001");
  changeField("componentsMatch", "YES");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(button("save")?.disabled).toBe(false));
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("저장했습니다."));
  changeField("itemQuery", "#8");
  button("readPage")?.click();
  await vi.waitFor(() => expect(sourceField("productIdentifier").value).toBe(""));
  expect(confirmReread).not.toHaveBeenCalled();
  changeField("productIdentifier", "HEG-002");
  confirmReread.mockReturnValue(false);
  button("readPage")?.click();
  await setImmediate();
  expect(confirmReread).toHaveBeenCalledTimes(1);
  expect(sourceField("productIdentifier").value).toBe("HEG-002");
});

it.each(["rejected", "unknown"])("저장이 %s 상태면 수정한 초안을 계속 보호한다", async outcome => {
  await readSourceFixture();
  changeField("memo", "저장할 메모");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  if (outcome === "unknown") request.mockRejectedValueOnce(new TypeError("connection lost"));
  else request.mockResolvedValueOnce(Response.json({ imported: 0, rejected: 1, results: [{ index: 0, ok: false, error: "등록 거절" }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(button("save")?.disabled).toBe(false));
  confirmReread.mockReturnValue(false);
  button("readPage")?.click();
  await setImmediate();
  expect(confirmReread).toHaveBeenCalledTimes(1);
  expect(sourceField("memo").value).toBe("저장할 메모");
});

it("지난번에 골랐던 물건이 바뀌면 초안을 지키고 최신 물건으로 구성품을 다시 확인한다", async () => {
  const first = "1".repeat(64);
  const latest = "2".repeat(64);
  const lookup = async (targetRevision: string) => {
    request.mockResolvedValueOnce(Response.json({ items: [{ id: 8, name: "기기", targetRevision }] }));
    button("findItems")?.click();
    await vi.waitFor(() => expect(radio()?.value).toBe("8"));
    radio()?.click();
  };
  const saved = () => Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 12 }] });
  await lookup(first);
  prepareSave();
  request.mockResolvedValueOnce(saved());
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 8, label: "기기", targetRevision: first }));
  expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body)).targetRevision).toBe(first);

  await readSourceFixture();
  changeField("componentsMatch", "YES");
  changeField("memo", "남길 내용");
  document.querySelector<HTMLInputElement>("#confirm")!.checked = true;
  request.mockResolvedValueOnce(Response.json({ code: "ITEM_CHANGED" }, { status: 409 }));
  button("save")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("물건 정보가 바뀌어"));
  expect(JSON.parse(String(request.mock.calls[2]?.[1]?.body))).toMatchObject({ itemId: 8, targetRevision: first });
  expect(radio()).toBeNull();
  expect(sourceField("componentsMatch").value).toBe("");
  expect(sourceField("memo").value).toBe("남길 내용");
  expect(sourceField("amount").value).toBe("30000");
  expect(document.querySelector<HTMLInputElement>("#confirm")?.checked).toBe(false);
  await lookup(latest);
  button("save")?.click();
  await setImmediate();
  expect(request).toHaveBeenCalledTimes(4);
  changeField("componentsMatch", "NO");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  request.mockResolvedValueOnce(saved());
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 8, label: "기기", targetRevision: latest }));
  expect(JSON.parse(String(request.mock.calls[4]?.[1]?.body))).toMatchObject({
    itemId: 8, targetRevision: latest, records: [{ amount: "30000", components_match: "NO", memo: "남길 내용" }],
  });
});

it("저장 대상이 없어졌다면 가격 초안을 보존하고 새 물건과 구성을 다시 확인한다", async () => {
  await readSourceFixture();
  changeField("bundleType", "BUNDLE");
  changeField("productIdentifier", "HEG-001");
  changeField("componentsMatch", "YES");
  document.querySelector<HTMLInputElement>("#confirm")!.checked = true;
  request.mockResolvedValueOnce(Response.json({ error: "물건을 찾을 수 없습니다.", code: "ITEM_NOT_FOUND" }, { status: 404 }));
  button("save")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("다른 물건"));
  expect(radio()).toBeNull();
  expect(sourceField("componentsMatch").value).toBe("");
  expect(document.querySelector<HTMLInputElement>("#confirm")?.checked).toBe(false);
  expect(["amount", "sourceUrl", "externalId", "bundleType", "productIdentifier"].map(id => sourceField(id).value))
    .toEqual(["30000", "https://web.joongna.com/product/101", "101", "BUNDLE", "HEG-001"]);
  button("save")?.click();
  await setImmediate();
  expect(request).toHaveBeenCalledTimes(1);

  request.mockResolvedValueOnce(Response.json({ items: [{ id: 8, name: "새 물건" }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("8"));
  radio()?.click();
  button("save")?.click();
  await setImmediate();
  expect(request).toHaveBeenCalledTimes(2);
  changeField("componentsMatch", "NO");
  document.querySelector<HTMLInputElement>("#confirm")!.click();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 21 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 8, label: "새 물건" }));
  expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))).toMatchObject({ itemId: 8, records: [{ amount: "30000", source_url: "https://web.joongna.com/product/101", bundle_type: "BUNDLE", product_identifier: "HEG-001", components_match: "NO" }] });
});

it("없는 물건은 이 팝업의 재읽기에서 제외하고 다른 팝업이 기억한 물건은 보존한다", async () => {
  prepareSave();
  request.mockResolvedValueOnce(Response.json({ error: "물건을 찾을 수 없습니다." }, { status: 404 }));
  button("save")?.click();
  await vi.waitFor(() => expect(document.getElementById("message")?.textContent).toContain("다른 물건"));
  expect(storage.lastItem).toEqual({ id: 7, label: "이전 기기" });
  const reads = vi.spyOn(chrome.scripting, "executeScript");
  button("readPage")?.click();
  await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
  await setImmediate();
  expect(radio()).toBeNull();
  storage.lastItem = { id: 9, label: "다른 팝업의 물건" };
  button("readPage")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("9"));
  expect(storage.lastItem).toEqual({ id: 9, label: "다른 팝업의 물건" });

  request.mockResolvedValueOnce(Response.json({ items: [{ id: 7, name: "복원한 물건" }] }));
  button("findItems")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("7"));
  radio()?.click();
  prepareSave();
  request.mockResolvedValueOnce(Response.json({ imported: 1, rejected: 0, results: [{ index: 0, ok: true, id: 22 }] }));
  button("save")?.click();
  await vi.waitFor(() => expect(storage.lastItem).toEqual({ id: 7, label: "복원한 물건" }));
  button("readPage")?.click();
  await vi.waitFor(() => expect(radio()?.value).toBe("7"));
});

it("물건 없음 응답에 저장 결과가 섞이면 원래 대상에서 저장 여부를 확인한다", async () => {
  const confirmation = prepareSave();
  request.mockResolvedValueOnce(Response.json({ error: "물건을 찾을 수 없습니다.", code: "ITEM_NOT_FOUND", imported: 1 }, { status: 404 }));
  button("save")?.click();
  await vi.waitFor(() => expect(document.querySelector<HTMLAnchorElement>("#message a")?.href).toBe("http://127.0.0.1:3000/items/7"));
  expect(confirmation.checked).toBe(false);
  expect(radio()?.checked).toBe(true);
  expect(document.getElementById("message")?.textContent).toContain("저장 여부");
});
