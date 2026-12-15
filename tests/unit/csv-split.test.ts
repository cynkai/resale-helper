import { expect, it } from "vitest";
import { buildCsv, MAX_CSV_BYTES, parseCsv, planCsvImport } from "@/lib/domain/csv";
import { MAX_SPLIT_BYTES, splitCsvForImport } from "@/lib/domain/csv-split";
import { buildItemsCsv, planItemsCsvImport } from "@/lib/domain/items-csv";

const header = "category,name,condition,memo";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function split(csv: string, kind: "items" | "prices" = "items") {
  const result = splitCsvForImport(encoder.encode(csv), kind);
  if ("error" in result) throw new Error(result.error);
  for (const { bytes } of result.parts) expect(bytes.length).toBeLessThanOrEqual(MAX_CSV_BYTES);
  return result.parts.map(({ bytes, count }) => ({ csv: decoder.decode(bytes), count }));
}

it("내보낸 물건 501개를 두 파일로 나눠 수식 보호 정보와 여러 줄 메모까지 순서대로 되살린다", () => {
  const sample = planItemsCsvImport(`${header}\nCONSOLE,기기,GOOD,`, []).valid[0]!.value;
  const rows = Array.from({ length: 501 }, (_, i) => ({
    ...sample, name: `=게임기 ${i}`, memo: i === 500 ? "'@원래 메모" : '구성품, "충전기"\r\n둘째 줄', isDemo: false,
  }));
  const csv = buildItemsCsv(rows);
  expect(planItemsCsvImport(csv, []).headerError).toContain("500행");
  const parts = split(csv);
  expect(parts.map(part => part.count)).toEqual([500, 1]);
  const imported = parts.flatMap(part => {
    expect(part.csv.startsWith("\uFEFF")).toBe(true);
    expect(part.csv).toContain("escaped_columns\r\n");
    const plan = planItemsCsvImport(part.csv, []);
    expect(plan.errors).toEqual([]);
    return plan.valid.map(({ value }) => ({ ...value, isDemo: false }));
  });
  expect(imported).toEqual(rows);
});

it("같은 가격 3,000행을 나눠도 각 조각을 구분하고 원래 값과 행 순서를 보존한다", () => {
  const prefix = "\uFEFF\r\nprice_type,amount,source_name,checked_date,memo,escaped_columns\r\n";
  const row = '\r\nASKING,3000,\'=장터,2026-11-01,"첫 줄, ""확인""\r\n둘째",source_name\r\n';
  const input = prefix + row.repeat(3000);
  const parts = split(input, "prices");
  expect(parts.map(p => p.count)).toEqual([1000, 1000, 1000]);
  expect(new Set(parts.map(p => p.csv)).size).toBe(3);
  expect(parts[0]?.csv).toBe(prefix + row.repeat(1000));
  expect(split(input, "prices")).toEqual(parts);
  for (const [index, part] of parts.entries()) {
    const plan = planCsvImport(part.csv, "2026-11-02", [], { id: 1, name: "기기", isDemo: false });
    expect(plan.headerError).toBeNull();
    expect(plan.errors).toEqual([]);
    expect(plan.valid).toHaveLength(1000);
    expect(plan.valid.every(r => r.value.sourceName === "=장터" && r.value.memo === '첫 줄, "확인"\r\n둘째')).toBe(true);
    if (index) {
      const [columns, ...records] = parseCsv(part.csv);
      const key = columns!.indexOf("source_record");
      expect(records.map(cells => Number(cells[key]))).toEqual(Array.from({ length: 1000 }, (_, i) => index * 1000 + i + 1));
    }
    expect(split(part.csv, "prices")).toEqual([part]);
  }
});

it("순번을 가진 조각을 복사해 합쳤다면 중복 순번을 덮어쓰지 않고 원본을 안내한다", () => {
  const header = "source_record,price_type,amount,source_name,checked_date\n";
  const block = Array.from({ length: 1000 }, (_, i) => `${1001 + i},ASKING,12000,장터,2026-11-01\n`).join("");
  const result = splitCsvForImport(encoder.encode(header + block + block), "prices");
  expect(result).toEqual({ error: expect.stringContaining("원본 CSV") });
});

it("가격 조각에 원본 순번을 추가하면서 1MB를 넘으면 행을 온전히 유지하며 한 번 더 나눈다", () => {
  const prefix = "price_type,amount,source_name,checked_date,memo\n";
  const base = "ASKING,1,A,2026-11-01,";
  const row = base + "a".repeat(999 - base.length) + "\n";
  const block = row.repeat(999) + row.slice(0, -1 - prefix.length) + "\n";
  expect(prefix.length + block.length).toBe(MAX_CSV_BYTES);
  const parts = split(prefix + block + block, "prices");
  expect(parts.length).toBeGreaterThan(2);
  expect(parts[0]?.csv).toBe(prefix + block);
  const values = parts.slice(1).flatMap(part => parseCsv(part.csv).slice(1).map(cells => cells.slice(1)));
  expect(values).toEqual(parseCsv(prefix + block).slice(1));
});

it("가격 자료 1,001건의 원래 매물 번호와 비교 포함 여부를 보존한다", () => {
  const target = { id: 23, name: "테스트", isDemo: false };
  const today = "2026-12-01";
  const sample = planCsvImport(`price_type,amount,source_name,checked_date\nASKING,3000,장터,${today}`, today, [], target).valid[0]!.value;
  const rows = Array.from({ length: 1001 }, (_, i) => ({
    ...sample, itemId: target.id, itemName: target.name, isDemo: false, inputRoute: "CSV" as const,
    externalId: `-${i}`, includedInComparison: i % 2 !== 0, fxRateE4: null, fxDate: null,
  }));
  const csv = buildCsv(rows);
  expect(planCsvImport(csv, today, [], target).headerError).toContain("1000행");
  const parts = split(csv, "prices");
  expect(parts.map(part => part.count)).toEqual([1000, 1]);
  const imported = parts.flatMap(part => planCsvImport(part.csv, today, [], target).valid.map(({ value }) =>
    [value.externalId, value.includedInComparison]));
  expect(imported).toEqual(rows.map(r => [r.externalId, r.includedInComparison]));
});

it("UTF-8 1MB 경계에서 한글·이모지·따옴표 안의 줄바꿈을 자르지 않고 원문 바이트를 유지한다", () => {
  const prefix = `\uFEFF${header}\r\n`;
  const row = 'CONSOLE,하나,GOOD,"🎮\r\n""충전기"""\r\n';
  const padding = MAX_CSV_BYTES - encoder.encode(prefix + row).length;
  const first = prefix + row.replace("🎮", "🎮" + "a".repeat(padding));
  const last = '\r\nBOOK,둘,GOOD,"  따옴표 ""\n줄바꿈  "\r\n\n';
  expect(split(first + last)).toEqual([{ csv: first, count: 1 }, { csv: prefix + last, count: 1 }]);
  expect(splitCsvForImport(encoder.encode(first.replace("🎮", "🎮a")), "items"))
    .toEqual({ error: expect.stringContaining("2행") });
});

it("1MB보다 큰 파일도 각 조각이 물건 수와 용량 한도를 모두 지키고 비어 있는 행은 세지 않는다", () => {
  const values = Array.from({ length: 450 }, (_, i) => `BOOK,도서 ${i},GOOD,"${"가".repeat(1500)}\n두 번째 줄"`);
  const csv = [header, ...values].join("\r\n\r\n");
  const parts = split(csv);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.flatMap(part => planItemsCsvImport(part.csv, []).valid.map(({ value }) => value.name)))
    .toEqual(values.map((_, i) => `도서 ${i}`));
  expect(parts.reduce((sum, part) => sum + part.count, 0)).toBe(450);
});

it.each([
  ["items", "category,name,condition,puchase_amount", "puchase_amount"],
  ["prices", "price_type,amount,source_name,checked_date,shipping_include", "shipping_include"],
  ["items", "category,name,condition,item_id", "item_id"],
  ["prices", "price_type,amount,source_name,checked_date,purchase_date", "purchase_date"],
  ["items", 'category,name,condition,"  NAME  "', "두 번 이상"],
  ["prices", "price_type,amount,source_name,checked_date, ", "비어 있는"],
  ["items", "name,condition", "필수 열"],
] as const)("나누기 전에 가져오기와 같은 머리글 오류를 알린다 (%s, %s)", (kind, columns, reason) => {
  const rows = kind === "items"
    ? "BOOK,도서,GOOD,12000\r\n".repeat(501)
    : "ASKING,3000,장터,2026-12-01,YES\r\n".repeat(1001);
  const csv = `\uFEFF\r\n${columns}\r\n${rows}`;
  const plan = kind === "items" ? planItemsCsvImport(csv, [])
    : planCsvImport(csv, "2026-12-01", [], { id: 1, name: "도서", isDemo: false });
  expect(plan.headerError).toContain(reason);
  const result = splitCsvForImport(encoder.encode(csv), kind);
  expect("error" in result ? result.error : result.parts.map(part => part.count)).toBe(`2행: ${plan.headerError}`);
});

it("대소문자와 공백을 무시해 열을 확인하고 원래 표기와 수식 보호 정보는 그대로 둔다", () => {
  const csv = '\uFEFF" Category ",NAME,Condition, IS_DEMO ," Escaped_Columns "\r\nBOOK,\'=도서,GOOD,false,name';
  expect(split(csv)).toEqual([{ csv, count: 1 }]);
  expect(planItemsCsvImport(csv, []).valid[0]?.value.name).toBe("=도서");
});

it.each([
  ["", "자료가 없습니다"],
  [header + "\r\n     \n", "자료가 없습니다"],
  [header + '\nBOOK,이름,GOOD,"메모"오류', "2행"],
  [header + '\r\nBOOK,제목,GOOD,"윗줄\n아랫줄"\r\nBOOK,책,GOOD,"열림', "4행"],
  [header + " ".repeat(MAX_CSV_BYTES) + "\nBOOK,제목,GOOD,", "머리글"],
])("빈 파일·잘못된 열·깨진 따옴표가 있으면 나눈 파일을 반환하지 않는다 (%#)", (text, reason) => {
  expect(splitCsvForImport(encoder.encode(text), "items")).toEqual({ error: expect.stringContaining(reason) });
});

it("끝부분의 문법 오류나 잘못된 인코딩 때문에 앞부분만 내려받지 않도록 한다", () => {
  const input = header + "\nBOOK,도서,GOOD,".repeat(502);
  const invalid = new Uint8Array([...encoder.encode(input), 0xe1]);
  expect(splitCsvForImport(invalid, "items")).toEqual({ error: expect.stringContaining("UTF-8") });
  expect(splitCsvForImport(encoder.encode(input + '"잘린 메모'), "items")).toEqual({ error: expect.stringContaining("503행") });
  expect(splitCsvForImport(new Uint8Array(MAX_SPLIT_BYTES + 1), "items")).toEqual({ error: expect.stringContaining("10MB") });
});

it("나눌 필요가 없는 파일은 BOM을 보태거나 필드의 공백을 바꾸지 않는다", () => {
  const csv = 'category,name,condition,memo\rBOOK,"책",GOOD,  앞뒤 공백  ';
  expect(split(csv)).toEqual([{ csv, count: 1 }]);
  expect(parseCsv(csv)[1]).toEqual(["BOOK", "책", "GOOD", "  앞뒤 공백  "]);
});
