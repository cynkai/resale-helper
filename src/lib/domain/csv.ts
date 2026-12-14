// 가격 자료 CSV 가져오기/내보내기. 외부 라이브러리 없이 RFC 4180 방식으로 처리한다.

import { listingIdKey, LISTING_CONFLICT_MESSAGE, type DedupKeyed } from "./compare";
import { CSV_COLUMNS, CSV_FORMATS, escapedColumnsHeader, parseCsvHeaders, type CsvFormat } from "./csv-columns";
import { CsvSyntaxError, readCsvRecords, type CsvRecord } from "./csv-records";
import { fxRateToPlain } from "./fx";
import { minorToPlain } from "./money";
import {
  validatePriceInput,
  type PriceField,
  type ValidPriceInput,
} from "./price-input";
import type { Currency, InputRoute, PriceType } from "./types";

export { CSV_COLUMNS };
export { CSV_REQUIRED_HEADERS, MAX_CSV_BYTES, MAX_CSV_ROWS } from "./csv-records";

/** RFC 4180 파서. 따옴표 안의 쉼표·줄바꿈·"" 이스케이프를 처리한다. */
export function parseCsv(text: string): string[][] {
  return readCsvRecords(text).map(({ cells }) => cells);
}

const formulaPrefix = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: string): string {
  const v = formulaPrefix.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** 수식 보호 문자가 붙은 열을 명시해 원래 값의 작은따옴표와 구분한다. */
export function buildImportableCsv(headers: readonly string[], rows: readonly string[][]): string {
  const needsEscapeInfo = rows.some((row) => row.some((cell) => formulaPrefix.test(cell)));
  const lines = [(needsEscapeInfo ? [...headers, escapedColumnsHeader] : headers).join(",")];
  for (const cells of rows) {
    const encoded = cells.map(escapeCsvCell);
    if (needsEscapeInfo) {
      const protectedHeaders = headers.filter((_, index) => formulaPrefix.test(cells[index] ?? ""));
      encoded.push(protectedHeaders.join(" "));
    }
    lines.push(encoded.join(","));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export type CsvRowError = { line: number; messages: string[] };
export type CsvPlan<Value> = {
  headerError: string | null;
  valid: { line: number; value: Value }[];
  errors: CsvRowError[];
};
export type CsvPrice = ValidPriceInput & { readonly includedInComparison: boolean };
export type CsvImportPlan = CsvPlan<CsvPrice>;
type CsvTarget = { readonly id: number; readonly name: string; readonly isDemo: boolean };

export function planCsvRows<Field extends string, Value>(
  text: string,
  format: CsvFormat<Field> & { readonly isDemo: boolean },
  validate: (raw: Partial<Record<Field, string>>, metadata: ReadonlyMap<string, string>) => { value: Value } | { messages: string[] },
): CsvPlan<Value> {
  const plan: CsvPlan<Value> = { headerError: null, valid: [], errors: [] };
  let rows: CsvRecord[];
  try {
    rows = readCsvRecords(text);
  } catch (error) {
    if (!(error instanceof CsvSyntaxError)) throw error;
    return { ...plan, headerError: error.message };
  }
  const [first, ...records] = rows;
  if (!first) return { ...plan, headerError: "빈 파일입니다. 첫 줄에 열 이름이 있어야 합니다." };
  const parsed = parseCsvHeaders(first.cells, format);
  if ("error" in parsed) return { ...plan, headerError: parsed.error };
  const { headers } = parsed;
  if (records.length > format.maxRows) return { ...plan, headerError: `한 번에 ${format.maxRows}행까지 가져올 수 있습니다.` };

  const fields = new Map(format.columns.map((col) => [col.header, col.field]));
  const escapedIndex = headers.indexOf(escapedColumnsHeader);
  for (const { line, cells } of records) {
    if (cells.length !== headers.length) {
      plan.errors.push({ line, messages: [`머리글은 ${headers.length}열인데 이 행은 ${cells.length}열입니다. 빈 칸의 쉼표와 값 안의 따옴표를 확인해 주세요.`] });
      continue;
    }
    const escaped = new Set((cells[escapedIndex] ?? "").split(" "));
    const raw: Partial<Record<Field, string>> = {};
    const metadata = new Map<string, string>();
    headers.forEach((header, index) => {
      const cell = cells[index] ?? "";
      const value = escaped.has(header) && cell.startsWith("'") && formulaPrefix.test(cell.slice(1)) ? cell.slice(1) : cell;
      const field = fields.get(header);
      if (field !== undefined) raw[field] = value;
      else metadata.set(header, value);
    });
    const mode = metadata.get("is_demo")?.trim().toLowerCase();
    if (mode && mode !== String(format.isDemo)) {
      const message = mode === "true" || mode === "false"
        ? `이 행은 ${mode === "true" ? "데모" : "실제"} 자료입니다. 현재 모드와 달라 건너뜁니다.`
        : "is_demo에는 true 또는 false를 적어 주세요.";
      plan.errors.push({ line, messages: [message] });
      continue;
    }
    const result = validate(raw, metadata);
    if ("messages" in result) plan.errors.push({ line, messages: result.messages });
    else plan.valid.push({ line, value: result.value });
  }
  return plan;
}

/** 같은 행의 ID와 URL이 모두 맞으면 중복 한 건, 각각 다른 행에 맞으면 충돌이다. */
function listingIndex(existing: readonly DedupKeyed[]) {
  const byId = new Map<string, number | "conflict">();
  const byUrl = new Map<string, number | "conflict">();
  let next = 0;
  function add(id: string | null, url: string | null) {
    const row = next++;
    if (id) byId.set(id, byId.has(id) ? "conflict" : row);
    if (url) byUrl.set(url, byUrl.has(url) ? "conflict" : row);
  }
  for (const row of existing) add(listingIdKey(row), row.normalizedUrl);

  return (row: DedupKeyed) => {
    const id = listingIdKey(row);
    const url = row.normalizedUrl;
    const idMatch = id ? byId.get(id) : undefined;
    const urlMatch = url ? byUrl.get(url) : undefined;
    if (idMatch === "conflict" || urlMatch === "conflict") return "conflict";
    if (idMatch !== undefined && urlMatch !== undefined && idMatch !== urlMatch) return "conflict";
    if (idMatch !== undefined || urlMatch !== undefined) return "duplicate";
    add(id, url);
    return "new";
  };
}

export function planCsvImport(
  text: string,
  today: string,
  existing: readonly DedupKeyed[],
  target: CsvTarget,
): CsvImportPlan {
  const headerLabel = new Map(CSV_COLUMNS.map((c) => [c.field, c.header]));
  const checkAndAdd = listingIndex(existing);
  return planCsvRows<PriceField, CsvPrice>(text, {
    ...CSV_FORMATS.prices,
    isDemo: target.isDemo,
  }, (raw, metadata) => {
    const name = metadata.get("item_name")?.trim();
    const id = metadata.get("item_id")?.trim();
    if ((name && name !== target.name) || (id && id !== String(target.id))) {
      return { messages: [`이 행의 물건(${name || "이름 없음"}${id ? ` #${id}` : ""})이 선택한 물건(${target.name} #${target.id})과 다릅니다.`] };
    }
    const inclusion = metadata.get("included_in_comparison")?.trim().toLowerCase();
    if (inclusion && inclusion !== "true" && inclusion !== "false") {
      return { messages: ["included_in_comparison에는 true 또는 false를 적어 주세요."] };
    }
    const result = validatePriceInput(raw, { route: "CSV", today });
    if (!result.ok) return {
      messages: Object.entries(result.errors).map(([f, m]) => `${headerLabel.get(f as PriceField) ?? f}: ${m}`),
    };
    const match = checkAndAdd(result.value);
    if (match === "conflict") {
      return { messages: [LISTING_CONFLICT_MESSAGE] };
    }
    if (match === "duplicate") {
      return { messages: ["이미 등록된 매물(휴지통 포함)과 출처 ID 또는 URL이 같아 건너뜁니다(중복)."] };
    }
    return { value: { ...result.value, includedInComparison: inclusion !== "false" } };
  });
}

export type ExportRow = {
  priceType: PriceType;
  amountMinor: number;
  currency: Currency;
  fxRateE4: number | null;
  fxDate: string | null;
  sourceName: string;
  sourceUrl: string | null;
  externalId: string | null;
  checkedDate: string;
  tradeDate: string | null;
  productIdentifier: string | null;
  condition: string | null;
  components: string | null;
  componentsMatch: string;
  bundleType: string;
  shippingIncluded: string;
  verificationMethod: string | null;
  quoteValidUntil: string | null;
  deductionTerms: string | null;
  memo: string | null;
  inputRoute: InputRoute;
  isDemo: boolean;
  itemName: string;
  itemId: number;
  includedInComparison: boolean;
};

export function buildCsv(rows: ExportRow[]): string {
  const headers = [...CSV_COLUMNS.map((c) => c.header), ...CSV_FORMATS.prices.metadata];
  return buildImportableCsv(headers, rows.map((r) => [
    r.priceType,
    minorToPlain(r.amountMinor, r.currency),
    r.currency,
    r.fxRateE4 === null ? "" : fxRateToPlain(r.fxRateE4),
    r.fxDate ?? "",
    r.sourceName,
    r.sourceUrl ?? "",
    r.externalId ?? "",
    r.checkedDate,
    r.tradeDate ?? "",
    r.productIdentifier ?? "",
    r.condition ?? "",
    r.components ?? "",
    r.componentsMatch,
    r.bundleType,
    r.shippingIncluded,
    r.verificationMethod ?? "",
    r.quoteValidUntil ?? "",
    r.deductionTerms ?? "",
    r.memo ?? "",
    r.inputRoute,
    r.isDemo ? "true" : "false",
    r.itemName,
    String(r.itemId),
    String(r.includedInComparison),
  ]));
}
