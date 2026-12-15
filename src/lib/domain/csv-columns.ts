// 브라우저에서 파일을 나눌 때는 입력값 검증 모듈을 불러오지 않는다.
import type { ItemField } from "./item-input";
import type { PriceField } from "./price-input";
import { CSV_REQUIRED_HEADERS, ITEM_CSV_REQUIRED_HEADERS, MAX_CSV_ROWS, MAX_ITEM_CSV_ROWS } from "./csv-records";

// CSV 열 이름(snake_case) ↔ 내부 필드
export const CSV_COLUMNS: { header: string; field: PriceField }[] = [
  { header: "price_type", field: "priceType" },
  { header: "amount", field: "amount" },
  { header: "currency", field: "currency" },
  { header: "fx_rate", field: "fxRate" },
  { header: "fx_date", field: "fxDate" },
  { header: "source_name", field: "sourceName" },
  { header: "source_url", field: "sourceUrl" },
  { header: "external_id", field: "externalId" },
  { header: "checked_date", field: "checkedDate" },
  { header: "trade_date", field: "tradeDate" },
  { header: "product_identifier", field: "productIdentifier" },
  { header: "condition", field: "condition" },
  { header: "components", field: "components" },
  { header: "components_match", field: "componentsMatch" },
  { header: "bundle_type", field: "bundleType" },
  { header: "shipping_included", field: "shippingIncluded" },
  { header: "verification_method", field: "verificationMethod" },
  { header: "quote_valid_until", field: "quoteValidUntil" },
  { header: "deduction_terms", field: "deductionTerms" },
  { header: "memo", field: "memo" },
];

export const ITEM_CSV_COLUMNS: { header: string; field: ItemField }[] = [
  { header: "category", field: "category" },
  { header: "name", field: "name" },
  { header: "identifier", field: "identifier" },
  { header: "condition", field: "condition" },
  { header: "status", field: "status" },
  { header: "defects", field: "defects" },
  { header: "components", field: "components" },
  { header: "memo", field: "memo" },
  { header: "author", field: "author" },
  { header: "publisher", field: "publisher" },
  { header: "edition", field: "edition" },
  { header: "has_writing", field: "hasWriting" },
  { header: "has_underline", field: "hasUnderline" },
  { header: "has_damage", field: "hasDamage" },
  { header: "has_supplement", field: "hasSupplement" },
  { header: "purchase_amount", field: "purchaseAmount" },
  { header: "purchase_date", field: "purchaseDate" },
];

export const escapedColumnsHeader = "escaped_columns";
export const sourceRecordHeader = "source_record";

export type CsvFormat<Field extends string> = {
  readonly columns: readonly { readonly header: string; readonly field: Field }[];
  readonly required: readonly string[];
  readonly metadata: readonly string[];
  readonly importOnly?: readonly string[];
  readonly maxRows: number;
};

export const CSV_FORMATS = {
  items: {
    columns: ITEM_CSV_COLUMNS,
    required: ITEM_CSV_REQUIRED_HEADERS,
    metadata: ["is_demo"],
    maxRows: MAX_ITEM_CSV_ROWS,
  },
  prices: {
    columns: CSV_COLUMNS,
    required: CSV_REQUIRED_HEADERS,
    metadata: ["input_route", "is_demo", "item_name", "item_id", "included_in_comparison"],
    importOnly: [sourceRecordHeader],
    maxRows: MAX_CSV_ROWS,
  },
};

export function parseCsvHeaders(cells: readonly string[], format: CsvFormat<string>): { headers: string[] } | { error: string } {
  const headers = cells.map((h) => h.trim().toLowerCase());
  if (headers.includes("")) return { error: "이름이 비어 있는 열이 있습니다." };
  const names = new Set<string>();
  for (const header of headers) {
    if (names.has(header)) return { error: `같은 열 이름이 두 번 이상 있습니다: ${header}` };
    names.add(header);
  }
  const missing = format.required.filter((h) => !names.has(h));
  if (missing.length) return { error: `필수 열이 없습니다: ${missing.join(", ")}` };
  const known = new Set([...format.columns.map((c) => c.header), ...format.metadata, ...(format.importOnly ?? []), escapedColumnsHeader]);
  const unknown = headers.filter((h) => !known.has(h));
  if (unknown.length) return { error: `알 수 없는 열이 있습니다: ${unknown.join(", ")}` };
  return { headers };
}
