import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { processCsvImport, readCsvUpload, type CsvImportState } from "@/lib/db/csv-import";
import { createItem, deletePrice, getItem, listAllItems, listPrices, listTrashedPrices, priceTargetRevision, purgePrice, trashItem } from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";

const TODAY = "2026-11-29";
const ITEMS = { kind: "items", isDemo: false } as const;
const ITEM_HEADER = "category,name,condition";
const PRICE_HEADER = "price_type,amount,source_name,checked_date,external_id";
let connection: ReturnType<typeof openDb>;

beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => { connection.close(); });

function item(name: string, isDemo = false) {
  const input = validateItemInput({ category: "CONSOLE", name, condition: "GOOD" });
  if (!input.ok) throw new Error("Invalid item fixture");
  return createItem(connection.db, isDemo, input.value);
}

function priceTarget(itemId: number, isDemo = false) {
  const current = getItem(connection.db, isDemo, itemId)!;
  return { kind: "prices", isDemo, itemId, targetRevision: priceTargetRevision(current) } as const;
}

async function run(
  target: Parameters<typeof processCsvImport>[1],
  content: BlobPart,
  intent?: "preview" | "confirm",
  review?: CsvImportState["preview"],
  today = TODAY,
  lines: (string | Blob)[] = review?.selectedLines.map(String) ?? [],
): Promise<CsvImportState> {
  const form = new FormData();
  form.set("file", new File([content], "records.csv"));
  if (intent) form.set("intent", intent);
  if (intent === "confirm") {
    if (review) form.set("fingerprint", review.fingerprint);
    for (const line of lines) form.append("selectedLine", line);
  }
  const upload = await readCsvUpload(form);
  if ("headerError" in upload) return upload;
  return processCsvImport(connection.db, target, upload, today);
}

describe("CSV 미리보기 후 가져오기", () => {
  it("같은 파일에서 이미 저장한 가격만 다시 묻고 명시적인 추가 등록도 재전송으로 중복되지 않는다", async () => {
    const target = priceTarget(item("게임기"));
    const row = 'ASKING,12000,장터,2026-11-01,,"기기\n본체"';
    const csv = [PRICE_HEADER + ",memo", row, row].join("\n");
    const { preview } = await run(target, csv, "preview");
    expect(preview?.selectedLines).toEqual([2, 4]);
    expect(await run(target, csv, "confirm", preview, TODAY, ["2"])).toMatchObject({ imported: 1 });

    const retry = await run(target, csv, "confirm", preview, TODAY, ["2"]);
    expect(retry.imported).toBeUndefined();
    expect(retry.preview?.selectedLines).toEqual([]);
    const direct = await run(target, csv);
    expect(direct.imported).toBeUndefined();
    expect(direct.preview?.selectedLines).toEqual([4]);
    expect(direct.preview?.rows[0]).toMatchObject({ line: 2, previous: { count: 1, trashed: 0 } });
    expect(listPrices(connection.db, target.itemId)).toHaveLength(1);

    expect(await run(target, csv, "confirm", direct.preview, TODAY, ["2"])).toMatchObject({ imported: 1 });
    const repeat = await run(target, csv, "confirm", direct.preview, TODAY, ["2"]);
    expect(repeat.preview?.selectedLines).toEqual([]);
    expect(repeat.preview?.rows[0]?.previous?.count).toBe(2);
    expect(listPrices(connection.db, target.itemId)).toHaveLength(2);
    expect(await run(target, csv, "confirm", (await run(target, csv, "preview")).preview)).toMatchObject({ imported: 1 });
  });

  it("재등록이 실패하면 직접 체크한 행을 유지하고 같은 요청으로 한 번만 다시 저장한다", async () => {
    const target = priceTarget(item("게임기"));
    const csv = PRICE_HEADER + "\nASKING,12000,장터,2026-11-01,\nASKING,13500,장터,2026-11-01,";
    expect(await run(target, csv)).toMatchObject({ imported: 2 });
    const { preview } = await run(target, csv, "preview");
    expect(preview?.selectedLines).toEqual([]);
    connection.sqlite.exec("create trigger fail_csv_repeat before insert on price_records begin select raise(abort, 'test'); end;");
    const failed = await run(target, csv, "confirm", preview, TODAY, ["3"]);
    expect(failed.preview).toEqual({ ...preview, selectedLines: [3] });
    expect(listPrices(connection.db, target.itemId)).toHaveLength(2);
    connection.sqlite.exec("drop trigger fail_csv_repeat");
    expect(await run(target, csv, "confirm", failed.preview)).toMatchObject({ imported: 1 });
    expect((await run(target, csv, "confirm", failed.preview)).preview?.selectedLines).toEqual([]);
    expect(listPrices(connection.db, target.itemId).map(p => p.amountMinor).sort((a, b) => a - b)).toEqual([12000, 13500, 13500]);
  });

  it("가격을 수정하거나 휴지통에 넣어도 이력을 유지하고 영구 삭제 후에는 다시 등록할 수 있다", async () => {
    const target = priceTarget(item("게임기"));
    const csv = PRICE_HEADER + "\nASKING,12500,장터,2026-11-01,";
    expect(await run(target, csv)).toMatchObject({ imported: 1 });
    const id = listPrices(connection.db, target.itemId)[0]!.id;
    connection.sqlite.prepare("update price_records set amount_minor = 13500 where id = ?").run(id);
    const live = await run(target, csv, "preview");
    expect(live.preview?.selectedLines).toEqual([]);
    deletePrice(connection.db, target.itemId, id);
    const stale = await run(target, csv, "confirm", live.preview, TODAY, ["2"]);
    expect(stale.preview?.rows[0]?.previous).toEqual({ count: 1, trashed: 1 });
    expect(listPrices(connection.db, target.itemId)).toHaveLength(0);
    const [trashed] = listTrashedPrices(connection.db, false);
    expect(purgePrice(connection.db, false, id, trashed!.revision)).toBe(true);
    expect(await run(target, csv)).toMatchObject({ imported: 1 });
    expect(await run(priceTarget(item("다른 기기")), csv)).toMatchObject({ imported: 1 });
    expect(await run(priceTarget(item("데모", true), true), csv)).toMatchObject({ imported: 1 });
    expect(await run(target, csv + "\n")).toMatchObject({ imported: 1 });
  });

  it("가격 저장 실패 시 행 이력까지 되돌리고 기존 매물 번호의 중복 검사를 유지한다", async () => {
    const target = priceTarget(item("게임기"));
    const csv = [PRICE_HEADER, "ASKING,12000,장터,2026-11-01,", "ASKING,15000,장터,2026-11-01,A"].join("\n");
    const { preview } = await run(target, csv, "preview");
    connection.sqlite.exec(`create trigger fail_price before insert on price_records
      when new.external_id = 'A' begin select raise(abort, 'test'); end;`);
    expect((await run(target, csv, "confirm", preview)).headerError).toContain("저장하지 못했습니다");
    expect(listPrices(connection.db, target.itemId)).toHaveLength(0);
    connection.sqlite.exec("drop trigger fail_price");
    expect(await run(target, csv, "confirm", preview)).toMatchObject({ imported: 2 });
    expect(await run(target, csv)).toMatchObject({
      rowErrors: [{ line: 3 }], preview: { selectedLines: [], rows: [{ line: 2, previous: { count: 1 } }] },
    });
    expect(listPrices(connection.db, target.itemId)).toHaveLength(2);
  });

  it("여러 줄 메모와 오류 행이 섞여도 선택한 물건만 파일 순서로 저장한다", async () => {
    const csv = [ITEM_HEADER + ",memo", 'BOOK,첫째,GOOD,"첫 줄\n둘째 줄"', "BOOK,오류,BAD,", "BOOK,보류,GOOD,", "BOOK,끝,GOOD,"].join("\n");
    const { preview } = await run(ITEMS, csv, "preview");
    expect(preview?.rows.map(row => row.line)).toEqual([2, 5, 6]);
    const saved = await run(ITEMS, csv, "confirm", preview, TODAY, ["6", "2"]);
    expect(saved).toMatchObject({ imported: 2, rowErrors: [{ line: 4 }] });
    expect(saved.message).toContain("선택하지 않은 1행");
    expect(listAllItems(connection.db, false).map(row => [row.name, row.memo])).toEqual([
      ["첫째", "첫 줄\n둘째 줄"], ["끝", null],
    ]);
  });

  it("빈 선택, 중복, 잘못된 줄 번호가 섞인 확인 요청은 일부도 저장하지 않는다", async () => {
    const csv = [ITEM_HEADER, "BOOK,첫째,GOOD", "BOOK,오류,BAD", "BOOK,마지막,FAIR"].join("\n");
    const { preview } = await run(ITEMS, csv, "preview");
    for (const invalid of [[], ["2", "2"], ["2", "3"], ["2", "1"], ["2", "5"], ["2", "04"], ["2", "4.0"], ["2", new Blob(["4"])]]) {
      const result = await run(ITEMS, csv, "confirm", preview, TODAY, invalid);
      expect(result.imported).toBeUndefined();
      expect(result.headerError).toContain("선택");
      expect(listAllItems(connection.db, false)).toHaveLength(0);
    }
    const data = new FormData();
    data.set("file", new File([csv], "items.csv"));
    data.set("selectedLine", "2");
    expect(await readCsvUpload(data)).toHaveProperty("headerError");
  });

  it("같은 파일을 다시 검사하면 선택했던 유효한 행만 체크하고 바뀐 파일에는 선택을 옮기지 않는다", async () => {
    const csv = [ITEM_HEADER + ",purchase_date", "BOOK,보류,GOOD,", "BOOK,중복,GOOD,", "BOOK,유지,GOOD,", "BOOK,새로 가능,GOOD,2026-11-30"].join("\n");
    const { preview } = await run(ITEMS, csv, "preview");
    const other = await run(ITEMS, ITEM_HEADER + "\nBOOK,중복,GOOD");
    expect(other.imported).toBe(1);
    const stale = await run(ITEMS, csv, "confirm", preview, "2026-11-30", ["3", "4"]);
    expect(stale.imported).toBeUndefined();
    expect(stale.preview?.selectedLines).toEqual([4]);
    expect(stale.preview?.rows.map(row => row.line)).toEqual([2, 4, 5]);
    const replaced = await run(ITEMS, csv.replace("유지", "다른 책"), "confirm", stale.preview, "2026-11-30", ["4"]);
    expect(replaced.preview?.selectedLines).toEqual([]);
    expect(replaced.imported).toBeUndefined();
    expect(listAllItems(connection.db, false).map(row => row.name)).toEqual(["중복"]);
  });

  it("비교 대상이 바뀌면 가격 선택을 보존하고 확인 후 선택한 출처만 저장한다", async () => {
    const id = item("가격 선택");
    const csv = [PRICE_HEADER, "ASKING,10000,장터,2026-10-03,A", "ASKING,20000,장터,2026-10-03,B"].join("\n");
    const original = priceTarget(id);
    const { preview } = await run(original, csv, "preview");
    connection.sqlite.prepare("UPDATE items SET components = '본체만' WHERE id = ?").run(id);
    const change = await run(original, csv, "confirm", preview, TODAY, ["3"]);
    expect(change.preview?.selectedLines).toEqual([3]);
    expect(listPrices(connection.db, id)).toHaveLength(0);
    const result = await run(priceTarget(id), csv, "confirm", change.preview, TODAY, ["3"]);
    expect(result.imported).toBe(1);
    expect(listPrices(connection.db, id).map(row => row.externalId)).toEqual(["B"]);
  });

  it("직접 등록한 같은 물건 두 개는 유지하고 같은 CSV의 추가 등록만 막는다", async () => {
    // Given: 같은 모델을 두 개 소유해 직접 각각 등록했다.
    const first = item("소유한 게임기".normalize("NFD"));
    const second = item("소유한 게임기");

    // When: 두 물건과 같은 이름의 CSV를 가져온다.
    const result = await run(ITEMS, `${ITEM_HEADER}\nCONSOLE,소유한 게임기,GOOD`);

    // Then: 직접 등록한 두 물건의 ID와 원문은 그대로이며 추가 행만 건너뛴다.
    expect(result).toMatchObject({ imported: 0, rowErrors: [{ line: 2 }] });
    expect(listAllItems(connection.db, false).map(({ id, name }) => ({ id, name }))).toEqual([
      { id: first, name: "소유한 게임기".normalize("NFD") },
      { id: second, name: "소유한 게임기" },
    ]);
  });

  it.each(["NFC", "NFD"] as const)("%s 물건을 가져온 뒤 한글 조합 방식만 바뀐 CSV는 중복 등록하지 않는다", async (form) => {
    // Given: 이름과 모델명에 한글이 있는 물건을 이미 가져왔다.
    const header = `${ITEM_HEADER},identifier`;
    const original = `CONSOLE,게임기,GOOD,한정판-1`.normalize(form);
    await run(ITEMS, `${header}\n${original}`);
    const otherForm = form === "NFC" ? "NFD" : "NFC";
    const duplicate = original.normalize(otherForm);

    // When: 같은 물건과 다른 모델의 물건을 한 파일로 다시 가져온다.
    const result = await run(ITEMS, `${header}\n${duplicate}\nCONSOLE,게임기,GOOD,한정판-2`);

    // Then: 실제로 다른 모델만 등록하고, 기존 표기를 보존한다.
    expect(result).toMatchObject({ imported: 1, rowErrors: [{ line: 2 }] });
    expect(listAllItems(connection.db, false).map(({ name, identifier }) => ({ name, identifier }))).toEqual([
      { name: "게임기".normalize(form), identifier: "한정판-1".normalize(form) },
      { name: "게임기", identifier: "한정판-2" },
    ]);
  });

  it("일반 CSV로 저장한 한글 물건명이 깨지면 파일 전체를 거부하고 UTF-8로 다시 올릴 수 있다", async () => {
    // CP949로 인코딩한 ‘한글’. 헤더·코드·다른 행은 모두 올바른 UTF-8이다.
    const csv = new Blob([`${ITEM_HEADER}\nBOOK,First,GOOD\nBOOK,`, Uint8Array.of(0xc7, 0xd1, 0xb1, 0xdb), ",GOOD"]);
    const result = await run(ITEMS, csv);
    expect(listAllItems(connection.db, false).map(({ name }) => name)).toEqual([]);
    expect(result.headerError).toContain("UTF-8");

    const valid = `\uFEFF${ITEM_HEADER}\nBOOK,한글�,GOOD`;
    const preview = await run(ITEMS, valid, "preview");
    expect(preview.preview?.rows.map(row => row.label)).toEqual(["한글�"]);
    expect(await run(ITEMS, valid, "confirm", preview.preview)).toMatchObject({ imported: 1 });
    expect(listAllItems(connection.db, false).map(({ name }) => name)).toEqual(["한글�"]);
  });

  it("잘린 UTF-8 문자가 있는 가격 자료는 미리보기 또는 가져오기에 포함하지 않는다", async () => {
    const itemId = item("인코딩 확인용");
    const target = priceTarget(itemId);
    const csv = new Blob([`${PRICE_HEADER}\nASKING,12000,장터,${TODAY},ID-`, Uint8Array.of(0xe3, 0x81)]);
    for (const intent of ["preview", "confirm", undefined] as const) {
      const result = await run(target, csv, intent);
      expect(result.headerError).toContain("UTF-8");
      expect(result.preview).toBeUndefined();
    }
    expect(listPrices(connection.db, itemId)).toEqual([]);
  });

  it("물건 검사는 쓰지 않고, 새 중복이 생기면 수정한 계획의 확인을 다시 받는다", async () => {
    const csv = [ITEM_HEADER, "CONSOLE,기기 1,GOOD", "ELECTRONICS,기기 2,FAIR", "BOOK,오류,WRONG"].join("\n");
    const preview = await run(ITEMS, csv, "preview");
    expect(preview.preview).toMatchObject({ count: 2, rows: [{ line: 2, label: "기기 1" }, { line: 3, label: "기기 2" }] });
    expect(preview.rowErrors).toMatchObject([{ line: 4 }]);
    expect(listAllItems(connection.db, false)).toHaveLength(0);

    item("기기 1");
    const changed = await run(ITEMS, csv, "confirm", preview.preview);
    expect(changed.preview).toMatchObject({ count: 1, rows: [{ line: 3, label: "기기 2" }] });
    expect(changed.rowErrors).toMatchObject([{ line: 2 }, { line: 4 }]);
    expect(changed.imported).toBeUndefined();
    expect(listAllItems(connection.db, false).map(({ name }) => name)).toEqual(["기기 1"]);

    expect(await run(ITEMS, csv, "confirm", changed.preview)).toMatchObject({ imported: 1 });
    expect(listAllItems(connection.db, false).map(({ name }) => name)).toEqual(["기기 1", "기기 2"]);
  });

  it("정규화한 계획이 같아도 파일 바이트가 바뀌면 다시 검사한다", async () => {
    const csv = `${ITEM_HEADER}\nCONSOLE,기기,GOOD`;
    const preview = await run(ITEMS, csv, "preview");
    const changed = await run(ITEMS, `\uFEFF${csv}`, "confirm", preview.preview);
    expect(changed.preview?.rows).toEqual(preview.preview?.rows);
    expect(changed.preview?.fingerprint).not.toBe(preview.preview?.fingerprint);
    expect(listAllItems(connection.db, false)).toHaveLength(0);
  });

  it("예전 미리보기 때의 날짜와 달라 등록할 행이 늘어나면 다시 확인한다", async () => {
    const csv = `${ITEM_HEADER},purchase_date\nCONSOLE,기기,GOOD,${TODAY}`;
    const preview = await run(ITEMS, csv, "preview", undefined, "2026-11-28");
    expect(preview.preview?.count).toBe(0);
    const changed = await run(ITEMS, csv, "confirm", preview.preview);
    expect(changed.preview?.count).toBe(1);
    expect(listAllItems(connection.db, false)).toHaveLength(0);
  });

  it("물건의 휴지통 행은 중복에서 빼고, 데모에서 물건을 등록하지 않는다", async () => {
    const id = item("기기");
    const csv = `${ITEM_HEADER}\nCONSOLE,기기,GOOD`;
    const preview = await run(ITEMS, csv, "preview");
    expect(preview.preview?.count).toBe(0);
    trashItem(connection.db, false, id);
    const changed = await run(ITEMS, csv, "confirm", preview.preview);
    expect(changed.preview?.count).toBe(1);
    expect(await run({ ...ITEMS, isDemo: true }, csv, "confirm", changed.preview)).toMatchObject({ headerError: expect.stringContaining("데모") });
    expect(listAllItems(connection.db, false)).toHaveLength(0);
    expect(await run(ITEMS, csv)).toMatchObject({ imported: 1 });
  });

  it.each(["direct", "preview", "confirm"] as const)("구성품이 바뀌면 %s도 새 가격 미리보기만 돌려주고 다시 확인할 때까지 쓰지 않는다", async intent => {
    const id = item("휴대용 기기");
    const original = priceTarget(id);
    const csv = [
      `${PRICE_HEADER},components_match,product_identifier,condition,components`,
      `ASKING,19000,장터,${TODAY},A,YES,H-3,GOOD,본체와 충전기`,
      `ASKING,23500,장터,${TODAY},B,NO,H-2,FAIR,본체`,
    ].join("\n");
    const first = await run(original, csv, "preview");
    connection.sqlite.prepare("UPDATE items SET components = '본체만', memo = '비공개 메모' WHERE id = ?").run(id);
    const changed = await run(original, csv, intent === "direct" ? undefined : intent, first.preview);
    expect(listPrices(connection.db, id)).toEqual([]);
    expect(changed.message).toContain("물건 정보가 바뀌어");
    expect(changed.preview?.priceTarget).toMatchObject({ name: "휴대용 기기", components: "본체만" });
    expect(JSON.stringify(changed)).not.toContain("비공개 메모");
    expect(changed.preview?.rows[0]?.detail).toContain("구성 같음");
    expect(changed.preview?.rows[1]?.detail).toContain("구성 다름");
    expect(changed.preview?.fingerprint).not.toBe(first.preview!.fingerprint);

    const refreshed = priceTarget(id);
    // 화면이 다시 그려져 물건 확인값만 최신으로 바뀌어도, 이전 미리보기로 저장할 수 없다.
    const replay = await run(refreshed, csv, "confirm", first.preview);
    expect(replay.preview).toEqual(changed.preview);
    expect(listPrices(connection.db, id)).toEqual([]);
    connection.sqlite.prepare("UPDATE items SET memo = '수정', status = 'LISTED', purchase_amount = 1234 WHERE id = ?").run(id);
    expect(await run(refreshed, csv, "confirm", changed.preview)).toMatchObject({ imported: 2 });
    expect(listPrices(connection.db, id).map(p => p.componentsMatch).sort()).toEqual(["NO", "YES"]);
  });

  it("확인값이 없는 이전 화면에서 바로 가져오기를 눌러도 가격 자료를 먼저 보여 준다", async () => {
    const itemId = item("기기");
    const result = await run({ ...priceTarget(itemId), targetRevision: "" }, `${PRICE_HEADER}\nASKING,10000,장터,${TODAY},A`);
    expect(listPrices(connection.db, itemId)).toEqual([]);
    expect(result.preview?.count).toBe(1);
  });

  it("가격 자료에 새 중복이 생기면 휴지통으로 이동해도 건너뛴다", async () => {
    const itemId = item("기기");
    const target = priceTarget(itemId);
    const first = `ASKING,10000,먼저 저장할 장터,${TODAY},A`;
    const second = `SOLD_LISTING,14000,나중에 저장할 장터,${TODAY},B`;
    const csv = [PRICE_HEADER, first, second].join("\n");
    const preview = await run(target, csv, "preview");
    expect(preview.preview?.count).toBe(2);
    expect(listPrices(connection.db, itemId)).toHaveLength(0);
    expect(await run(target, `${PRICE_HEADER}\n${first}`)).toMatchObject({ imported: 1 });
    deletePrice(connection.db, itemId, listPrices(connection.db, itemId)[0]!.id);

    const changed = await run(target, csv, "confirm", preview.preview);
    expect(changed.rowErrors).toMatchObject([{ line: 2, messages: [expect.stringContaining("휴지통 포함")] }]);
    expect(changed.preview).toMatchObject({ count: 1, rows: [{ line: 3, label: "나중에 저장할 장터" }] });
    expect(listPrices(connection.db, itemId)).toHaveLength(0);
    expect(await run(target, csv, "confirm", changed.preview)).toMatchObject({ imported: 1 });
    expect(listPrices(connection.db, itemId)).toMatchObject([{ externalId: "B", inputRoute: "CSV" }]);
  });

  it("가격 미리보기는 대상 물건과 모드에 묶이며 휴지통 대상에 쓰지 않는다", async () => {
    const itemId = item("기기");
    const target = priceTarget(itemId);
    const demoId = item("기기", true);
    const csv = `${PRICE_HEADER}\nASKING,10000,장터,${TODAY},A`;
    const preview = await run(target, csv, "preview");

    const other = await run({ ...target, itemId: demoId, isDemo: true }, csv, "confirm", preview.preview);
    expect(other.preview?.count).toBe(1);
    expect(other.preview?.fingerprint).not.toBe(preview.preview?.fingerprint);
    expect(listPrices(connection.db, demoId)).toHaveLength(0);
    expect(await run({ ...target, isDemo: true }, csv, "confirm", preview.preview)).toMatchObject({ headerError: expect.stringContaining("모드") });

    trashItem(connection.db, false, itemId);
    expect(await run(target, csv, "confirm", preview.preview)).toMatchObject({ headerError: expect.stringContaining("휴지통") });
    expect(listPrices(connection.db, itemId)).toHaveLength(0);
  });

  it("저장 도중 실패하면 먼저 저장한 행도 되돌리고 같은 검토로 재시도할 수 있다", async () => {
    const csv = [ITEM_HEADER, "CONSOLE,먼저,GOOD", "CONSOLE,실패,GOOD"].join("\n");
    const preview = await run(ITEMS, csv, "preview");
    connection.sqlite.exec(`
      create trigger fail_csv_insert before insert on items
      when new.name = '실패' begin select raise(abort, 'test'); end;
    `);
    const failed = await run(ITEMS, csv, "confirm", preview.preview);
    expect(failed.headerError).toContain("새로 등록된 행은 없습니다");
    expect(failed.preview).toEqual(preview.preview);
    expect(listAllItems(connection.db, false)).toHaveLength(0);
    expect((await run(ITEMS, csv)).headerError).toContain("새로 등록된 행은 없습니다");
    expect(listAllItems(connection.db, false)).toHaveLength(0);

    connection.sqlite.exec("drop trigger fail_csv_insert");
    expect(await run(ITEMS, csv, "confirm", failed.preview)).toMatchObject({ imported: 2 });
  });
});
