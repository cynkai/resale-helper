import { CATEGORIES, type Category } from "./types";
import { TRIAGE_VERDICTS, type TriageVerdict } from "./triage";

export type TriageFilters = { verdict?: TriageVerdict; category?: Category };
type FilterInput = string | string[] | undefined;

function readFilter<T extends string>(raw: FilterInput, allowed: readonly T[]) {
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const value = values.length === 1 ? allowed.find((choice) => choice === values[0]) : undefined;
  return { value, invalid: values.length > 0 && value === undefined };
}

/** 존재하지 않는 조건과 조건을 주지 않은 요청을 구분한다. */
export function readTriageFilters(raw: { verdict?: FilterInput; category?: FilterInput }) {
  const verdict = readFilter(raw.verdict, TRIAGE_VERDICTS);
  const category = readFilter(raw.category, CATEGORIES);
  return {
    filters: { verdict: verdict.value, category: category.value },
    invalid: verdict.invalid || category.invalid,
  };
}

export function triageFilterQuery({ verdict, category }: TriageFilters): string {
  const params = new URLSearchParams();
  if (verdict) params.set("verdict", verdict);
  if (category) params.set("category", category);
  return params.toString();
}

export function filterTriageRows<R extends { item: { category: Category }; result: { verdict: TriageVerdict } }>(rows: R[], filters: TriageFilters): R[] {
  return rows.filter(({ item, result }) =>
    (!filters.verdict || result.verdict === filters.verdict) && (!filters.category || item.category === filters.category),
  );
}
