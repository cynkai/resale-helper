// 데이터 접근 계층. 모든 조회·변경은 isDemo로 범위를 제한해 데모와 실제 자료가 섞이지 않게 한다.

import { createHash } from "node:crypto";
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "./client";
import {
  costPresets,
  costScenarios,
  items,
  listingTemplates,
  offers,
  postedPrices,
  priceHistory,
  priceRecords,
  saleResults,
  userSettings,
  type CostScenario,
  type Item,
  type PostedPrice,
  type PriceHistoryRow,
  type PriceRecord,
  type SaleResult,
} from "./schema";
import { listPhotosByItem } from "./photos";
import { computeNet } from "../domain/net";
import { plannedCostItems } from "../domain/review";
import { basisIssues, primaryScenario } from "../domain/scenario";
import { todayYmd } from "../today";
import { isSameListing } from "../domain/compare";
import { normalizeIdentifier, normalizeIsbn } from "../domain/isbn";
import { modelLookupKey } from "../domain/model-identifier";
import type { CsvPrice, ExportRow } from "../domain/csv";
import type { ValidCostPreset } from "../domain/cost-preset";
import { ITEM_FIELDS, type ValidItemInput } from "../domain/item-input";
import type { OfferStatus, ValidOfferInput } from "../domain/offer";
import type { ValidPostedPriceInput } from "../domain/posted-price";
import { PRICE_FIELDS, type ValidPriceInput } from "../domain/price-input";
import type { Category, InputRoute, ItemStatus, PriceType, SaleMethod } from "../domain/types";

const now = sql`(datetime('now'))`;

/** 비교한 필드만 갱신해, 저장할 값에 DB 행 전체가 들어와도 다른 화면의 설정을 덮어쓰지 않는다. */
function editFields<T, K extends keyof T>(row: T, fields: readonly K[]): Pick<T, K> {
  return Object.fromEntries(fields.map((field) => [field, row[field]])) as Pick<T, K>;
}

/** 물건 번호별로 묶는다(물건마다 전체 배열을 다시 훑지 않도록). */
function byItem<T extends { itemId: number }>(rows: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) {
    const list = m.get(r.itemId);
    if (list) list.push(r);
    else m.set(r.itemId, [r]);
  }
  return m;
}

/** 그 모드의, 휴지통에 들어가지 않은 물건. 물건을 읽는 모든 조회가 이 조건을 쓴다. */
const live = (isDemo: boolean) => and(eq(items.isDemo, isDemo), isNull(items.deletedAt))!;

// ---- 물건 ----

export const ITEM_SORTS = ["updated", "registered", "name"] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];
export const ITEM_SORT_LABEL: Record<ItemSort, string> = {
  updated: "최근에 고친 순",
  registered: "최근에 등록한 순",
  name: "이름순",
};

export type ItemFilter = {
  q?: string;
  category?: Category;
  status?: ItemStatus;
  sort?: ItemSort;
};

const basicItemSearchColumns = [items.name, items.identifier, items.author];
const fullItemSearchColumns = [
  ...basicItemSearchColumns,
  items.publisher,
  items.edition,
  items.components,
  items.defects,
  items.memo,
];

/** 전체 모델 코드의 표기만 비교한다. 접미사와 나머지 문자는 그대로 둔다. */
function matchingModelCode(identifier: string): SQL | undefined {
  const key = modelLookupKey(identifier);
  if (!key) return;
  return sql`model_lookup_key(${items.identifier}) = ${key}`;
}

function itemSearch(q: string | undefined, columns: typeof fullItemSearchColumns): SQL | undefined {
  const query = q?.trim();
  if (!query) return;
  const pattern = `%${query.normalize("NFC").replace(/[!%_]/g, "!$&")}%`;
  const isbn = normalizeIsbn(query);
  const modelCode = matchingModelCode(query);
  return or(
    ...columns.map((column) => sql`text_nfc(${column}) like ${pattern} escape '!'`),
    isbn.ok ? and(eq(items.category, "BOOK"), eq(items.identifier, isbn.isbn13)) : undefined,
    modelCode ? and(inArray(items.category, ["CONSOLE", "ELECTRONICS"]), modelCode) : undefined,
  );
}

export function listItems(db: Db, isDemo: boolean, f: ItemFilter = {}) {
  const conds: (SQL | undefined)[] = [live(isDemo), itemSearch(f.q, fullItemSearchColumns)];
  if (f.category) conds.push(eq(items.category, f.category));
  if (f.status) conds.push(eq(items.status, f.status));
  return db
    .select({
      item: items,
      // 하위 질의 안에서 열 이름이 모호해지지 않도록 테이블 이름을 직접 적는다.
      priceCount: sql<number>`(select count(*) from price_records p where p.item_id = "items"."id" and p.deleted_at is null)`,
      scenarioCount: sql<number>`(select count(*) from cost_scenarios c where c.item_id = "items"."id")`,
      result: saleResults,
      openOfferCount: sql<number>`(select count(*) from offers o where o.item_id = "items"."id" and o.status = 'OPEN')`,
      // 대표 사진(맨 앞 사진)의 번호. 사진이 없으면 null.
      coverPhotoId: sql<number | null>`(select ph.id from item_photos ph where ph.item_id = "items"."id" order by ph.position, ph.id limit 1)`,
    })
    .from(items)
    .leftJoin(saleResults, eq(saleResults.itemId, items.id))
    .where(and(...conds))
    .orderBy(
      ...(f.sort === "name"
        ? [asc(items.name), asc(items.id)]
        : f.sort === "registered"
          ? [desc(items.id)]
          : [desc(items.updatedAt), desc(items.id)]),
    )
    .all()
    .map(({ result, ...row }) => ({
      ...row,
      resultCount: result ? 1 : 0,
      revision: itemActionRevision(row.item, result),
    }));
}

/** 가져오기 대상 선택에 필요한 실제 물건 정보만 최근 수정 순으로 반환한다. */
export function listImportTargets(db: Db, q: string | number) {
  return db
    .select()
    .from(items)
    .where(and(live(false), typeof q === "number" ? eq(items.id, q) : itemSearch(q, basicItemSearchColumns)))
    .orderBy(desc(items.updatedAt), desc(items.id))
    .limit(50)
    .all()
    .map(item => ({
      id: item.id, name: item.name, identifier: item.identifier,
      category: item.category, condition: item.condition, status: item.status,
      targetRevision: priceTargetRevision(item),
    }));
}

export function getItem(db: Db, isDemo: boolean, id: number): Item | undefined {
  return db
    .select()
    .from(items)
    .where(and(eq(items.id, id), live(isDemo)))
    .get();
}

export function createItem(db: Db, isDemo: boolean, v: ValidItemInput): number {
  const r = db
    .insert(items)
    .values({ ...v, purchaseAmount: v.purchaseAmount ?? null, purchaseDate: v.purchaseDate ?? null, isDemo })
    .returning({ id: items.id })
    .get();
  return r.id;
}

/** 수정 폼의 대상과 그 폼이 덮어쓸 값만 비교한다. 휴지통에서 되살리거나 판매 방식을 선택해도 같은 내용이면 다시 저장할 수 있다. */
export function itemEditRevision(item: Item): string {
  return createHash("sha256").update(JSON.stringify(["item", item.isDemo, item.id, editFields(item, ITEM_FIELDS)])).digest("hex");
}

type UpdateItemResult = { ok: true } | { ok: false; reason: "NOT_FOUND" | "CHANGED" };

export function updateItem(db: Db, isDemo: boolean, id: number, v: ValidItemInput, expectedRevision?: string): UpdateItemResult {
  return db.transaction((tx): UpdateItemResult => {
    const before = getItem(tx, isDemo, id);
    if (!before) return { ok: false, reason: "NOT_FOUND" };
    if (expectedRevision !== undefined && expectedRevision !== itemEditRevision(before)) return { ok: false, reason: "CHANGED" };
    const hasResult = tx.select({ id: saleResults.id }).from(saleResults).where(eq(saleResults.itemId, id));
    tx.update(items)
      .set({
        ...editFields(v, ITEM_FIELDS),
        status: sql`case when ${exists(hasResult)} then 'SOLD' else ${v.status} end`,
        purchaseAmount: v.purchaseAmount ?? null,
        purchaseDate: v.purchaseDate ?? null,
        updatedAt: now,
      })
      .where(and(eq(items.id, id), live(isDemo)))
      .run();
    return { ok: true };
  }, { behavior: "immediate" });
}

/**
 * 물건 상태를 보유 중·판매 중 사이에서 바꾼다(수정 화면을 거치지 않는 빠른 변경).
 * 판매 완료는 판매 결과를 기록할 때만 되므로 여기서는 만들지 않고, 판매 결과가 있는 물건은 바꾸지 않는다.
 */
export function setItemStatus(db: Db, isDemo: boolean, id: number, status: "OWNED" | "LISTED"): boolean {
  const result = db.select({ id: saleResults.id }).from(saleResults).where(eq(saleResults.itemId, id));
  return (
    db
      .update(items)
      .set({ status, updatedAt: now })
      .where(and(eq(items.id, id), live(isDemo), ne(items.status, status), notExists(result)))
      .returning({ id: items.id })
      .all().length === 1
  );
}

/** 수정 폼보다 넓게 판매 방식·판매 결과·휴지통 회차까지 대조한다. 같은 내용의 재저장은 허용한다. */
export function itemActionRevision(item: Item, result: SaleResult | null | undefined): string {
  return createHash("sha256").update(JSON.stringify([
    { ...item, updatedAt: undefined },
    result ? { ...result, updatedAt: undefined } : null,
  ])).digest("hex");
}

/** 상세 삭제와 일괄 작업 모두 확인한 물건만 바꾼다. 확인과 변경 사이에 다른 쓰기가 끼어들지 않게 한다. */
export function bulkItems(db: Db, isDemo: boolean, selected: ReadonlyMap<number, string>, op: "LISTED" | "OWNED" | "TRASH"): { done: number; skipped: number } {
  return db.transaction((tx) => {
    const current = tx.select({ item: items, result: saleResults }).from(items)
      .leftJoin(saleResults, eq(saleResults.itemId, items.id))
      .where(and(live(isDemo), inArray(items.id, [...selected.keys()]))).all();
    let done = 0;
    for (const { item, result } of current) {
      if (selected.get(item.id) !== itemActionRevision(item, result)) continue;
      if (op === "TRASH") {
        if (trashItem(tx, isDemo, item.id)) done++;
      } else if (setItemStatus(tx, isDemo, item.id, op)) done++;
    }
    return { done, skipped: selected.size - done };
  }, { behavior: "immediate" });
}

/** 등록 순서로 바로 앞·뒤 물건(같은 모드, 휴지통 제외). 여러 물건을 차례로 손볼 때 쓴다. */
export function adjacentItems(db: Db, isDemo: boolean, id: number): { prev: { id: number; name: string } | null; next: { id: number; name: string } | null } {
  const pick = { id: items.id, name: items.name };
  const prev = db.select(pick).from(items).where(and(live(isDemo), sql`${items.id} < ${id}`)).orderBy(desc(items.id)).limit(1).get();
  const next = db.select(pick).from(items).where(and(live(isDemo), sql`${items.id} > ${id}`)).orderBy(asc(items.id)).limit(1).get();
  return { prev: prev ?? null, next: next ?? null };
}

// ---- 휴지통 ----

/** 물건을 휴지통으로 옮긴다. 딸린 자료는 그대로 두므로 되살리면 모두 돌아온다. */
export function trashItem(db: Db, isDemo: boolean, id: number): boolean {
  return db.update(items)
    .set({ deletedAt: now, updatedAt: now, trashGeneration: sql`${items.trashGeneration} + 1` })
    .where(and(eq(items.id, id), live(isDemo))).run().changes === 1;
}

const trashed = (isDemo: boolean) => and(eq(items.isDemo, isDemo), isNotNull(items.deletedAt))!;

function withTrashRevision<T extends object>(row: T) {
  return { ...row, revision: createHash("sha256").update(JSON.stringify(row)).digest("hex") };
}

/** 휴지통의 물건(최근에 넣은 것부터)과 딸린 자료 건수. */
export function listTrashedItems(db: Db, isDemo: boolean, id?: number) {
  return db
    .select({
      item: items,
      priceCount: sql<number>`(select count(*) from price_records p where p.item_id = "items"."id")`,
      scenarioCount: sql<number>`(select count(*) from cost_scenarios c where c.item_id = "items"."id")`,
      resultCount: sql<number>`(select count(*) from sale_results r where r.item_id = "items"."id")`,
      historyCount: sql<number>`(select count(*) from price_history h join price_records p on p.id = h.price_record_id where p.item_id = "items"."id")`,
      offerCount: sql<number>`(select count(*) from offers o where o.item_id = "items"."id")`,
      postedCount: sql<number>`(select count(*) from posted_prices p where p.item_id = "items"."id")`,
      photoCount: sql<number>`(select count(*) from item_photos ph where ph.item_id = "items"."id")`,
    })
    .from(items)
    .where(and(trashed(isDemo), id === undefined ? undefined : eq(items.id, id)))
    .orderBy(desc(items.deletedAt), desc(items.id))
    .all().map(withTrashRevision);
}

export function countTrashedItems(db: Db, isDemo: boolean): number {
  return db.select({ n: sql<number>`count(*)` }).from(items).where(trashed(isDemo)).get()!.n;
}

/** 휴지통에서 되살린다. 휴지통에 있는 물건에만 동작한다. */
export function restoreItem(db: Db, isDemo: boolean, id: number, expectedRevision?: string): boolean {
  return db.transaction((tx) => {
    if (expectedRevision !== undefined && listTrashedItems(tx, isDemo, id)[0]?.revision !== expectedRevision) return false;
    return tx.update(items).set({ deletedAt: null, updatedAt: now }).where(and(eq(items.id, id), trashed(isDemo))).run().changes === 1;
  }, { behavior: "immediate" });
}

/** 휴지통의 물건 하나를 완전히 지운다(딸린 자료도 함께). 살아 있는 물건은 지우지 않는다. */
export function purgeItem(db: Db, isDemo: boolean, id: number, revision: string): boolean {
  return db.transaction((tx) => {
    const [row] = listTrashedItems(tx, isDemo, id);
    if (!row || row.revision !== revision) return false;
    return tx.delete(items).where(and(eq(items.id, id), trashed(isDemo))).run().changes === 1;
  }, { behavior: "immediate" });
}

/** 물건 여러 개를 한 번에 등록한다(전부 성공하거나 전부 실패). */
export function createItems(db: Db, isDemo: boolean, values: ValidItemInput[]): number {
  if (values.length === 0) return 0;
  db.transaction((tx) => {
    for (const v of values) tx.insert(items).values({ ...v, isDemo }).run();
  });
  return values.length;
}

/**
 * 같은 물건을 하나 더 등록한다(책 두 권, 같은 기기 두 대). 물건 정보만 베끼고 상태는 보유 중으로 둔다.
 * 가격 자료·계산·선택·판매 결과·제안·올린 가격·산 가격·사진은 베끼지 않는다(물건마다 따로 확인해야 하는 값이다).
 */
export function duplicateItem(db: Db, isDemo: boolean, id: number): number | null {
  const src = getItem(db, isDemo, id);
  if (!src) return null;
  return createItem(db, isDemo, {
    category: src.category,
    status: "OWNED",
    name: src.name,
    identifier: src.identifier,
    condition: src.condition,
    defects: src.defects,
    components: src.components,
    memo: src.memo,
    author: src.author,
    publisher: src.publisher,
    edition: src.edition,
    hasWriting: src.hasWriting,
    hasUnderline: src.hasUnderline,
    hasDamage: src.hasDamage,
    hasSupplement: src.hasSupplement,
  });
}

/** 현재 모드의 물건 전체(등록 순서). CSV 내보내기·중복 확인용. */
export function listAllItems(db: Db, isDemo: boolean): Item[] {
  return db.select().from(items).where(live(isDemo)).orderBy(asc(items.id)).all();
}

// ---- 가격 자료 ----

/** 매물과 대조할 물건의 특성만 확인한다. 메모·구입가·판매 진행 상황은 가격 자료 입력과 무관하다. */
export function priceTargetFields(item: Item) {
  return editFields(item, [
    "category", "name", "identifier", "condition", "components", "defects",
    "author", "publisher", "edition", "hasWriting", "hasUnderline", "hasDamage", "hasSupplement",
  ]);
}

export function priceTargetRevision(item: Item): string {
  const target = priceTargetFields(item);
  return createHash("sha256").update(JSON.stringify(["price-target", item.isDemo, item.id, target])).digest("hex");
}

/** 휴지통에 없는 가격 자료. 비교·점검·내보내기 등 자료를 읽는 곳은 모두 이 조건을 쓴다. */
const livePrice = isNull(priceRecords.deletedAt);

export function listPrices(db: Db, itemId: number, isDemo?: boolean): PriceRecord[] {
  return db
    .select()
    .from(priceRecords)
    .where(and(eq(priceRecords.itemId, itemId), livePrice, isDemo === undefined ? undefined : eq(priceRecords.isDemo, isDemo)))
    .orderBy(asc(priceRecords.priceType), desc(priceRecords.checkedDate), asc(priceRecords.id))
    .all();
}

export function getPrice(db: Db, itemId: number, id: number): PriceRecord | undefined {
  return db
    .select()
    .from(priceRecords)
    .where(and(eq(priceRecords.id, id), eq(priceRecords.itemId, itemId), livePrice))
    .get();
}

/** 중복 판별용: 휴지통에 있는 자료까지 포함한 물건의 가격 자료 전체. */
export function listPricesForDedup(db: Db, itemId: number): PriceRecord[] {
  return db.select().from(priceRecords).where(eq(priceRecords.itemId, itemId)).all();
}

/** 한 번 읽은 자료로 충돌·휴지통·수정 가능한 단일 중복을 구분한다. */
function findDuplicate(db: Db, itemId: number, v: Parameters<typeof isSameListing>[1], exceptId?: number): Exclude<SaveResult, { ok: true }> | null {
  const matches = listPricesForDedup(db, itemId).filter((e) => e.id !== exceptId && isSameListing(e, v));
  if (matches.length > 1) return { ok: false, reason: "CONFLICT" };
  const duplicate = matches[0];
  if (!duplicate) return null;
  if (duplicate.deletedAt !== null) return { ok: false, reason: "DUPLICATE", inTrash: true };
  const { id, amountMinor, currency, priceType } = duplicate;
  return { ok: false, reason: "DUPLICATE", inTrash: false, duplicate: { id, amountMinor, currency, priceType } };
}

export type SaveResult =
  | { readonly ok: true; readonly id: number }
  | { readonly ok: false; readonly reason: "CONFLICT" }
  | { readonly ok: false; readonly reason: "DUPLICATE"; readonly inTrash: true }
  | { readonly ok: false; readonly reason: "DUPLICATE"; readonly inTrash: false; readonly duplicate: Readonly<Pick<PriceRecord, "id" | "amountMinor" | "currency" | "priceType">> };

/** 같은 매물(출처+외부 ID 또는 정규화 URL)이 이미 있으면(휴지통 포함) 저장하지 않는다. */
export function insertPrice(db: Db, item: Item, v: ValidPriceInput, route: InputRoute): SaveResult {
  const dup = findDuplicate(db, item.id, v);
  if (dup) return dup;
  const r = db
    .insert(priceRecords)
    .values({ ...v, itemId: item.id, isDemo: item.isDemo, inputRoute: route })
    .returning({ id: priceRecords.id })
    .get();
  return { ok: true, id: r.id };
}

export type UpdatePriceResult = SaveResult
  | { readonly ok: false; readonly reason: "NOT_FOUND" }
  | { readonly ok: false; readonly reason: "CHANGED" };

type ManualPriceTarget = { itemId: number; isDemo: boolean; targetRevision: string; priceId: number | null; editRevision: string };
type ManualPriceResult = UpdatePriceResult | { ok: false; reason: "ITEM_MISSING" | "ITEM_CHANGED" };

/** 물건을 확인한 시점부터 가격 및 이력 저장까지 하나의 쓰기 트랜잭션으로 처리한다. */
export function saveManualPrice(db: Db, target: ManualPriceTarget, value: ValidPriceInput): ManualPriceResult {
  return db.transaction((tx): ManualPriceResult => {
    const item = getItem(tx, target.isDemo, target.itemId);
    if (!item) return { ok: false, reason: "ITEM_MISSING" };
    if (priceTargetRevision(item) !== target.targetRevision) return { ok: false, reason: "ITEM_CHANGED" };
    return target.priceId === null
      ? insertPrice(tx, item, value, "MANUAL")
      : updatePrice(tx, item, target.priceId, value, target.editRevision);
  }, { behavior: "immediate" });
}

const priceEditFields = PRICE_FIELDS.map((field) => {
  if (field === "amount") return "amountMinor";
  if (field === "fxRate") return "fxRateE4";
  return field;
});

export function priceEditRevision(price: PriceRecord): string {
  return createHash("sha256").update(JSON.stringify(["price", price.isDemo, price.itemId, price.id, editFields(price, priceEditFields)])).digest("hex");
}

export function updatePrice(db: Db, item: Item, id: number, v: ValidPriceInput, expectedRevision?: string): UpdatePriceResult {
  return db.transaction((tx): UpdatePriceResult => {
    if (!getItem(tx, item.isDemo, item.id)) return { ok: false, reason: "NOT_FOUND" };
    const before = getPrice(tx, item.id, id);
    if (!before || before.isDemo !== item.isDemo) return { ok: false, reason: "NOT_FOUND" };
    if (expectedRevision !== undefined && expectedRevision !== priceEditRevision(before)) return { ok: false, reason: "CHANGED" };
    const dup = findDuplicate(tx, item.id, v, id);
    if (dup) return dup;
    if (
      before.amountMinor !== v.amountMinor || before.currency !== v.currency || before.checkedDate !== v.checkedDate ||
      before.priceType !== v.priceType || before.sourceName !== v.sourceName
    ) {
      recordPreviousPrice(tx, before);
    }
    tx.update(priceRecords)
      .set({ ...editFields(v, priceEditFields), normalizedUrl: v.normalizedUrl, updatedAt: now })
      .where(and(eq(priceRecords.id, id), eq(priceRecords.itemId, item.id), livePrice))
      .run();
    return { ok: true, id };
  }, { behavior: "immediate" });
}

/**
 * 출처에서 다시 확인했더니 가격이 그대로일 때: 확인일만 오늘로 바꾸고, 이전 확인일을 이력에 남긴다.
 * 이미 오늘 확인한 자료이거나 확인일이 오늘보다 뒤면 아무것도 하지 않는다.
 */
export function recheckPrice(db: Db, itemId: number, id: number, today: string): boolean {
  return db.transaction((tx) => {
    const before = getPrice(tx, itemId, id);
    if (!before || before.checkedDate >= today) return false;
    recordPriceRecheck(tx, before, today);
    return true;
  }, { behavior: "immediate" });
}

function recordPreviousPrice(db: Db, before: PriceRecord): void {
  db.insert(priceHistory)
    .values({
      priceRecordId: before.id,
      priceType: before.priceType,
      sourceName: before.sourceName,
      amountMinor: before.amountMinor,
      currency: before.currency,
      checkedDate: before.checkedDate,
    })
    .run();
}

function recordPriceRecheck(db: Db, before: PriceRecord, today: string): void {
  recordPreviousPrice(db, before);
  db.update(priceRecords)
    .set({ checkedDate: today, updatedAt: now })
    .where(and(eq(priceRecords.id, before.id), eq(priceRecords.itemId, before.itemId), livePrice))
    .run();
}

export type ReviewedPrice = { readonly id: number; readonly revision: string };
export type RecheckResult =
  | { readonly ok: true; readonly updated: number }
  | { readonly ok: false; readonly reason: "CHANGED" | "NOT_FOUND" };

/** Abort the whole selection if any still-unchecked evidence changed since rendering. */
export function recheckReviewedPrices(db: Db, item: Item, selected: readonly ReviewedPrice[], today: string): RecheckResult {
  return db.transaction((tx): RecheckResult => {
    if (!getItem(tx, item.isDemo, item.id)) return { ok: false, reason: "NOT_FOUND" };
    const pending: PriceRecord[] = [];
    for (const expected of selected) {
      const current = getPrice(tx, item.id, expected.id);
      if (!current || current.isDemo !== item.isDemo) return { ok: false, reason: "NOT_FOUND" };
      // A retry cannot certify anything new once this date is already recorded.
      if (current.checkedDate >= today) continue;
      if (expected.revision !== priceEditRevision(current)) return { ok: false, reason: "CHANGED" };
      pending.push(current);
    }
    for (const current of pending) recordPriceRecheck(tx, current, today);
    return { ok: true, updated: pending.length };
  }, { behavior: "immediate" });
}

/** 여러 자료를 한 번에 "오늘 다시 확인함"으로. 이미 오늘 확인한 자료는 건너뛴다. 바뀐 건수를 돌려준다. */
export function recheckPrices(db: Db, itemId: number, ids: number[], today: string): number {
  return db.transaction((tx) => ids.filter((id) => recheckPrice(tx, itemId, id, today)).length, { behavior: "immediate" });
}

/** 물건의 가격 자료들에 남은 이전 값(가격 자료별, 오래된 것부터). */
export function listPriceHistory(db: Db, itemId: number): Map<number, PriceHistoryRow[]> {
  const rows = db
    .select({ h: priceHistory })
    .from(priceHistory)
    .innerJoin(priceRecords, eq(priceRecords.id, priceHistory.priceRecordId))
    .where(and(eq(priceRecords.itemId, itemId), livePrice))
    .orderBy(asc(priceHistory.checkedDate), asc(priceHistory.id))
    .all();
  const map = new Map<number, PriceHistoryRow[]>();
  for (const { h } of rows) {
    const list = map.get(h.priceRecordId);
    if (list) list.push(h);
    else map.set(h.priceRecordId, [h]);
  }
  return map;
}

/** 가격 자료를 휴지통으로 옮긴다(이전 값 이력도 그대로 둔다). */
export function deletePrice(db: Db, itemId: number, id: number): void {
  deletePrices(db, itemId, [id]);
}

export type DeleteReviewedPricesResult =
  | { readonly ok: true; readonly deleted: number }
  | { readonly ok: false; readonly reason: "CHANGED" | "NOT_FOUND" };

export function priceDeleteRevision(price: PriceRecord): string {
  return createHash("sha256").update(JSON.stringify(["price-delete", priceEditRevision(price), price.includedInComparison])).digest("hex");
}

/** Check the entire reviewed selection before moving any records to trash. */
export function deleteReviewedPrices(db: Db, item: Item, selected: readonly ReviewedPrice[]): DeleteReviewedPricesResult {
  return db.transaction((tx): DeleteReviewedPricesResult => {
    if (!getItem(tx, item.isDemo, item.id)) return { ok: false, reason: "NOT_FOUND" };
    for (const expected of selected) {
      const current = getPrice(tx, item.id, expected.id);
      if (!current || current.isDemo !== item.isDemo) return { ok: false, reason: "NOT_FOUND" };
      if (expected.revision !== priceDeleteRevision(current)) return { ok: false, reason: "CHANGED" };
    }
    return { ok: true, deleted: deletePrices(tx, item.id, selected.map(({ id }) => id)) };
  }, { behavior: "immediate" });
}

export function setPriceIncluded(db: Db, itemId: number, id: number, included: boolean): void {
  db.update(priceRecords)
    .set({ includedInComparison: included, updatedAt: now })
    .where(and(eq(priceRecords.id, id), eq(priceRecords.itemId, itemId), livePrice))
    .run();
}

export type SetReviewedPricesIncludedResult =
  | { readonly ok: true; readonly updated: number }
  | { readonly ok: false; readonly reason: "CHANGED" | "NOT_FOUND" };

/** Validate all selected evidence before changing any comparison choice. */
export function setReviewedPricesIncluded(db: Db, item: Item, selected: readonly ReviewedPrice[], included: boolean): SetReviewedPricesIncludedResult {
  return db.transaction((tx): SetReviewedPricesIncludedResult => {
    if (!getItem(tx, item.isDemo, item.id)) return { ok: false, reason: "NOT_FOUND" };
    const pending: number[] = [];
    for (const expected of selected) {
      const current = getPrice(tx, item.id, expected.id);
      if (!current || current.isDemo !== item.isDemo) return { ok: false, reason: "NOT_FOUND" };
      if (!/^[a-f0-9]{64}$/.test(expected.revision)) return { ok: false, reason: "CHANGED" };
      // An already-applied choice does not include or exclude any new evidence.
      if (current.includedInComparison === included) continue;
      if (expected.revision !== priceEditRevision(current)) return { ok: false, reason: "CHANGED" };
      pending.push(current.id);
    }
    return { ok: true, updated: setPricesIncluded(tx, item.id, pending, included) };
  }, { behavior: "immediate" });
}

/** 여러 자료를 한 번에 비교에 넣거나 뺀다. 그 물건의 자료만 바뀐다. 바뀐 건수를 돌려준다. */
export function setPricesIncluded(db: Db, itemId: number, ids: number[], included: boolean): number {
  if (ids.length === 0) return 0;
  return db
    .update(priceRecords)
    .set({ includedInComparison: included, updatedAt: now })
    .where(and(inArray(priceRecords.id, ids), eq(priceRecords.itemId, itemId), livePrice))
    .returning({ id: priceRecords.id })
    .all().length;
}

/** 여러 자료를 한 번에 휴지통으로 옮긴다. 그 물건의 자료만 옮겨진다. 옮긴 건수를 돌려준다. */
export function deletePrices(db: Db, itemId: number, ids: number[]): number {
  if (ids.length === 0) return 0;
  return db
    .update(priceRecords)
    .set({ deletedAt: now, updatedAt: now, trashGeneration: sql`${priceRecords.trashGeneration} + 1` })
    .where(and(inArray(priceRecords.id, ids), eq(priceRecords.itemId, itemId), livePrice))
    .returning({ id: priceRecords.id })
    .all().length;
}

const trashedPrice = (isDemo: boolean) => and(eq(priceRecords.isDemo, isDemo), isNotNull(priceRecords.deletedAt))!;

/** 휴지통의 가격 자료(살아 있는 물건의 것만, 최근에 넣은 것부터). 물건째 휴지통에 간 자료는 물건과 함께 보인다. */
export function listTrashedPrices(db: Db, isDemo: boolean, id?: number) {
  return db
    .select({
      p: priceRecords,
      itemName: items.name,
      historyCount: sql<number>`(select count(*) from price_history h where h.price_record_id = "price_records"."id")`,
    })
    .from(priceRecords)
    .innerJoin(items, eq(items.id, priceRecords.itemId))
    .where(and(trashedPrice(isDemo), live(isDemo), id === undefined ? undefined : eq(priceRecords.id, id)))
    .orderBy(desc(priceRecords.deletedAt), desc(priceRecords.id))
    .all().map(withTrashRevision);
}

/** 휴지통에 있는 가격 자료 수. itemId를 주면 그 물건의 것만, 아니면 살아 있는 물건 전체의 것. */
export function countTrashedPrices(db: Db, isDemo: boolean, itemId?: number): number {
  return db
    .select({ n: sql<number>`count(*)` })
    .from(priceRecords)
    .innerJoin(items, eq(items.id, priceRecords.itemId))
    .where(and(trashedPrice(isDemo), live(isDemo), itemId !== undefined ? eq(priceRecords.itemId, itemId) : undefined))
    .get()!.n;
}

/** 휴지통의 가격 자료를 되살린다. 물건이 살아 있을 때만. 되살린 자료의 물건 번호를 돌려준다. */
export function restorePrice(db: Db, isDemo: boolean, id: number, expectedRevision?: string): number | null {
  return db.transaction((tx) => {
    if (expectedRevision !== undefined && listTrashedPrices(tx, isDemo, id)[0]?.revision !== expectedRevision) return null;
    const row = tx.update(priceRecords)
      .set({ deletedAt: null, updatedAt: now })
      .where(and(eq(priceRecords.id, id), trashedPrice(isDemo), inArray(priceRecords.itemId, tx.select({ id: items.id }).from(items).where(live(isDemo)))))
      .returning({ itemId: priceRecords.itemId }).get();
    return row?.itemId ?? null;
  }, { behavior: "immediate" });
}

/** 휴지통의 가격 자료 하나를 완전히 지운다(그 자료를 기준으로 삼은 계산은 "기준 자료 삭제됨"으로 남는다). */
export function purgePrice(db: Db, isDemo: boolean, id: number, revision: string): boolean {
  return db.transaction((tx) => {
    const [row] = listTrashedPrices(tx, isDemo, id);
    if (!row || row.revision !== revision) return false;
    return tx.delete(priceRecords).where(and(eq(priceRecords.id, id), trashedPrice(isDemo))).run().changes === 1;
  }, { behavior: "immediate" });
}

function readTrashSnapshot(db: Db, isDemo: boolean) {
  const rows = listTrashedItems(db, isDemo);
  const prices = listTrashedPrices(db, isDemo);
  const revision = createHash("sha256").update(JSON.stringify({
    isDemo,
    items: rows.map(({ revision }) => revision),
    prices: prices.map(({ revision }) => revision),
  })).digest("hex");
  return { rows, prices, revision };
}

/** 화면 목록과 확인용 값은 같은 읽기 시점에 만든다. */
export function reviewTrash(db: Db, isDemo: boolean) {
  return db.transaction((tx) => readTrashSnapshot(tx, isDemo));
}

/** 확인한 모드와 목록이 최신일 때만 삭제한다. 바뀌었으면 기록을 건드리지 않고 null을 돌려준다. */
export function emptyTrash(db: Db, isDemo: boolean, revision: string): number | null {
  if (!/^[a-f0-9]{64}$/.test(revision)) return null;
  return db.transaction((tx) => {
    if (readTrashSnapshot(tx, isDemo).revision !== revision) return null;
    const standalonePriceIds = tx.select({ id: priceRecords.id }).from(priceRecords)
      .innerJoin(items, eq(items.id, priceRecords.itemId)).where(and(trashedPrice(isDemo), live(isDemo)));
    tx.delete(priceRecords).where(inArray(priceRecords.id, standalonePriceIds)).run();
    // 물건 전체를 지울 때는 딸린 가격·계산·판매 결과도 외래 키를 따라 함께 지워진다.
    return tx.delete(items).where(trashed(isDemo)).run().changes;
  }, { behavior: "immediate" });
}

export function importPrices(db: Db, item: Item, values: readonly (CsvPrice & { csvRowKey?: string | null })[]): number {
  return db.transaction((tx) => {
    for (const v of values) {
      tx.insert(priceRecords)
        .values({ ...v, itemId: item.id, isDemo: item.isDemo, inputRoute: "CSV" })
        .run();
    }
    return values.length;
  });
}

export function exportRows(db: Db, isDemo: boolean, itemId?: number): ExportRow[] {
  const conds = [eq(priceRecords.isDemo, isDemo), live(isDemo), livePrice];
  if (itemId !== undefined) conds.push(eq(priceRecords.itemId, itemId));
  return db
    .select({ p: priceRecords, itemName: items.name })
    .from(priceRecords)
    .innerJoin(items, eq(items.id, priceRecords.itemId))
    .where(and(...conds))
    .orderBy(asc(priceRecords.itemId), asc(priceRecords.id))
    .all()
    .map(({ p, itemName }) => ({ ...p, itemName }));
}

// ---- 비용 시나리오·판매 방식 ----

export type ScenarioInput = {
  saleAmount: number;
  basisPriceRecordId: number | null;
  basisPriceType: PriceType | null;
  feeMode: "AMOUNT" | "RATE";
  feeAmount: number | null;
  feeRateBp: number | null;
  shipping: number | null;
  packing: number | null;
  transport: number | null;
  expectedMinutes: number | null;
  memo: string | null;
};

/** 기준 계산 지정과 수정 시각은 비용 편집 폼에서 덮어쓰지 않는다. */
export function scenarioEditRevision(scenario: ScenarioInput & { id: number; channel: string }): string {
  const edited = editFields(scenario, [
    "id", "channel", "saleAmount", "basisPriceRecordId", "basisPriceType", "feeMode", "feeAmount", "feeRateBp",
    "shipping", "packing", "transport", "expectedMinutes", "memo",
  ]);
  return createHash("sha256").update(JSON.stringify(edited)).digest("hex");
}

/** 입력한 순서대로. */
export function listScenarios(db: Db, itemId: number) {
  return db.select().from(costScenarios).where(eq(costScenarios.itemId, itemId)).orderBy(asc(costScenarios.id)).all();
}

/** 같은 방식·같은 판매처 이름의 계산이 있으면 고치고 없으면 만든다. */
export function upsertScenario(db: Db, itemId: number, method: SaleMethod, v: ScenarioInput, channel = ""): number {
  return db.insert(costScenarios)
    .values({ ...v, itemId, method, channel })
    .onConflictDoUpdate({
      target: [costScenarios.itemId, costScenarios.method, costScenarios.channel],
      set: { ...v, updatedAt: now },
    })
    .returning({ id: costScenarios.id }).get().id;
}

/** 저장된 계산을 고친다(판매처 이름도 바꿀 수 있다). 이름이 겹치는지는 호출하는 쪽에서 먼저 확인한다. */
export function updateScenario(db: Db, itemId: number, id: number, channel: string, v: ScenarioInput): void {
  db.transaction((tx) => {
    const before = tx.select().from(costScenarios).where(and(eq(costScenarios.id, id), eq(costScenarios.itemId, itemId))).get();
    if (!before) return;
    tx.update(costScenarios).set({ ...v, channel, updatedAt: now }).where(eq(costScenarios.id, id)).run();
    // 고른 계산의 이름만 바꾼 것이면 선택이 그 계산을 계속 가리키게 한다(금액 스냅샷은 건드리지 않는다).
    if (before.channel !== channel) {
      tx.update(items)
        .set({ chosenChannel: channel })
        .where(
          and(
            eq(items.id, itemId),
            eq(items.chosenMethod, before.method),
            eq(sql`coalesce(${items.chosenChannel}, '')`, before.channel),
          ),
        )
        .run();
    }
  });
}

export function scenarioRemovalRevision(scenario: ScenarioInput & { id: number; channel: string; isPrimary: boolean }): string {
  return `${scenarioEditRevision(scenario)}:${Number(scenario.isPrimary)}`;
}

export function deleteScenario(db: Db, isDemo: boolean, itemId: number, id: number, expectedRevision: string): boolean {
  return db.transaction((tx) => {
    const target = and(eq(costScenarios.id, id), eq(costScenarios.itemId, itemId));
    const scenario = tx.select().from(costScenarios).where(target).get();
    if (!scenario || !getItem(tx, isDemo, itemId) || scenarioRemovalRevision(scenario) !== expectedRevision) return false;
    return tx.delete(costScenarios).where(target).run().changes === 1;
  }, { behavior: "immediate" });
}

/** 그 방식의 기준 계산을 하나로 정한다(같은 방식의 다른 계산은 기준에서 내린다). */
export function setPrimaryScenario(
  db: Db, itemId: number, id: number,
  reviewed?: { isDemo: boolean; scenarioRevision: string; primaryRevision: string },
): boolean {
  return db.transaction((tx) => {
    const scenarios = listScenarios(tx, itemId);
    const sc = scenarios.find(row => row.id === id);
    if (!sc || (reviewed && !getItem(tx, reviewed.isDemo, itemId))) return false;
    if (reviewed) {
      const primary = primaryScenario(scenarios, sc.method);
      if (primary?.id === id) return true;
      if (String(primary?.id ?? "none") !== reviewed.primaryRevision || scenarioEditRevision(sc) !== reviewed.scenarioRevision) return false;
    }
    tx.update(costScenarios)
      .set({ isPrimary: false })
      .where(and(eq(costScenarios.itemId, itemId), eq(costScenarios.method, sc.method)))
      .run();
    tx.update(costScenarios).set({ isPrimary: true, updatedAt: now }).where(eq(costScenarios.id, id)).run();
    return true;
  }, { behavior: "immediate" });
}

/** 현재 모드에서 내가 적어 본 판매처 이름(계산과 판매 결과). 입력 자동완성용이며 앱이 가진 목록이 아니다. */
/** 출처 이름 제안: 현재 모드의 살아 있는 가격 자료에 쓴 출처 이름(많이 쓴 순, 같으면 가나다순, 최대 limit개). */
export function listSourceNames(db: Db, isDemo: boolean, limit = 50): string[] {
  return db
    .select({ s: priceRecords.sourceName, n: sql<number>`count(*)` })
    .from(priceRecords)
    .innerJoin(items, eq(items.id, priceRecords.itemId))
    .where(and(live(isDemo), eq(priceRecords.isDemo, isDemo), livePrice))
    .groupBy(priceRecords.sourceName)
    .orderBy(desc(sql`count(*)`), asc(priceRecords.sourceName))
    .limit(limit)
    .all()
    .map((r) => r.s);
}

export function listChannelNames(db: Db, isDemo: boolean): string[] {
  const a = db
    .selectDistinct({ c: costScenarios.channel })
    .from(costScenarios)
    .innerJoin(items, eq(items.id, costScenarios.itemId))
    .where(live(isDemo))
    .all();
  const b = db
    .selectDistinct({ c: saleResults.channel })
    .from(saleResults)
    .innerJoin(items, eq(items.id, saleResults.itemId))
    .where(live(isDemo))
    .all();
  return [...new Set([...a, ...b].map((r) => r.c).filter((c) => c !== ""))].sort((x, y) => x.localeCompare(y, "ko"));
}

/** 선택 당시 값과 비교할 실제 결과를 함께 확인한다. 같은 내용의 재저장은 선택에 영향을 주지 않는다. */
export function chosenMethodRevision(item: Item, result?: SaleResult): string {
  return createHash("sha256").update(JSON.stringify([
    item.id, item.isDemo, item.chosenMethod, item.chosenChannel, item.chosenSaleAmount, item.chosenNetAmount, item.chosenEstimate, item.chosenAt,
    item.saleResultGeneration, result ? { ...result, updatedAt: undefined } : null,
  ])).digest("hex");
}

export function setChosenMethod(
  db: Db,
  isDemo: boolean,
  itemId: number,
  scenarioId: number | null,
  today = todayYmd(),
  expectedRevision?: string,
  expectedChoice?: string,
): boolean {
  return db.transaction((tx) => {
    const item = getItem(tx, isDemo, itemId);
    if (!item || (expectedChoice !== undefined && chosenMethodRevision(item, getSaleResult(tx, itemId)) !== expectedChoice)) return false;
    const sc = scenarioId === null ? undefined : tx.select().from(costScenarios)
      .where(and(eq(costScenarios.id, scenarioId), eq(costScenarios.itemId, itemId))).get();
    if (expectedRevision !== undefined && scenarioId !== null && (!sc || scenarioEditRevision(sc) !== expectedRevision)) return false;
    if (scenarioId !== null && !sc) throw new Error("먼저 이 방식의 금액과 비용을 저장해 주세요.");
    if (sc) {
      const basis = sc.basisPriceRecordId === null ? undefined : getPrice(tx, itemId, sc.basisPriceRecordId);
      if (basisIssues(sc, basis, today).length > 0) throw new Error("기준 가격 자료를 확인하고 계산을 다시 저장해 주세요.");
    }
    tx.update(items)
      .set({
        chosenMethod: sc?.method ?? null,
        chosenChannel: sc?.channel ?? null,
        chosenSaleAmount: sc?.saleAmount ?? null,
        chosenNetAmount: sc ? computeNet(sc).net : null,
        chosenEstimate: sc ? { channel: sc.channel, expectedMinutes: sc.expectedMinutes, costs: plannedCostItems(sc) } : null,
        chosenAt: sc ? sql`(datetime('now'))` : null,
        updatedAt: now,
      })
      .where(and(eq(items.id, itemId), live(isDemo)))
      .run();
    return true;
  }, { behavior: "immediate" });
}

// ---- 실제 판매 결과 ----

export type SaleResultInput = {
  channel: string;
  soldDate: string;
  amount: number;
  costTotal: number | null;
  /** 항목별 실제 비용(선택). 넘기지 않으면 적지 않은 것으로 저장한다. */
  feeActual?: number | null;
  shippingActual?: number | null;
  packingActual?: number | null;
  transportActual?: number | null;
  minutesSpent: number | null;
  memo: string | null;
};

export function getSaleResult(db: Db, itemId: number) {
  return db.select().from(saleResults).where(eq(saleResults.itemId, itemId)).get();
}

/** 초 단위로 같은 시간에 수정돼도 다른 내용이면 이전 화면의 저장을 막는다. */
export function saleResultRevision(result: ReturnType<typeof getSaleResult>, generation = 0): string {
  if (!result) return generation === 0 ? "unrecorded" : `unrecorded:${generation}`;
  return createHash("sha256").update(JSON.stringify(result)).digest("hex");
}

type SaleResultFailure = { ok: false; reason: "ITEM_MISSING" | "RESULT_CHANGED" };
type SaleResultSave = { ok: true; revision: string } | SaleResultFailure | { ok: false; reason: "OFFER_CHANGED" };

export function upsertSaleResult(
  db: Db,
  isDemo: boolean,
  itemId: number,
  input: SaleResultInput,
  expectedRevision?: string,
  offerBasis?: { id: number; onlyAccepted: boolean },
): SaleResultSave {
  const v = {
    ...input,
    feeActual: input.feeActual ?? null,
    shippingActual: input.shippingActual ?? null,
    packingActual: input.packingActual ?? null,
    transportActual: input.transportActual ?? null,
  };
  return db.transaction((tx): SaleResultSave => {
    const item = getItem(tx, isDemo, itemId);
    if (!item) return { ok: false, reason: "ITEM_MISSING" };
    if (expectedRevision !== undefined && saleResultRevision(getSaleResult(tx, itemId), item.saleResultGeneration) !== expectedRevision) {
      return { ok: false, reason: "RESULT_CHANGED" };
    }
    if (offerBasis) {
      const accepted = tx.select({ id: offers.id }).from(offers).where(and(
        eq(offers.itemId, itemId), eq(offers.status, "ACCEPTED"),
        offerBasis.onlyAccepted ? undefined : eq(offers.id, offerBasis.id),
      )).limit(2).all();
      if (accepted.length !== 1 || accepted[0]?.id !== offerBasis.id) return { ok: false, reason: "OFFER_CHANGED" };
    }
    const saved = tx.insert(saleResults)
      .values({ ...v, itemId })
      .onConflictDoUpdate({ target: saleResults.itemId, set: { ...v, updatedAt: now } })
      .returning()
      .get();
    tx.update(items)
      .set({ status: "SOLD", updatedAt: now })
      .where(and(eq(items.id, itemId), live(isDemo)))
      .run();
    return { ok: true, revision: saleResultRevision(saved) };
  }, { behavior: "immediate" });
}

/** 현재 모드의 판매 완료 기록과 선택 당시 예상 소요시간. */
export function listSaleReviews(db: Db, isDemo: boolean) {
  return db
    .select({ item: items, result: saleResults })
    .from(saleResults)
    .innerJoin(items, eq(items.id, saleResults.itemId))
    .where(live(isDemo))
    .orderBy(desc(saleResults.soldDate), desc(saleResults.id))
    .all()
    .map((row) => ({
      ...row,
      expectedMinutes: row.item.chosenEstimate?.expectedMinutes ?? null,
      plannedChannel: row.item.chosenEstimate?.channel ?? row.item.chosenChannel,
    }));
}

function matchingItemIdentifier(item: Pick<Item, "category" | "identifier">): SQL | undefined {
  const key = normalizeIdentifier(item.identifier, item.category);
  return key === null ? undefined : sql`item_identifier_key(${items.identifier}, ${items.category}) = ${key}`;
}

/**
 * 같은 식별자(ISBN·모델명)의 다른 물건을 내가 전에 판 기록. 카테고리와 식별자가 같아야 한다.
 * 내가 기록한 값이며 가격 자료가 아니다(비교·요약에 넣지 않고 보여 주기만 한다).
 */
export function listPastSalesForSameIdentifier(db: Db, isDemo: boolean, item: Pick<Item, "id" | "category" | "identifier">) {
  const sameIdentifier = matchingItemIdentifier(item);
  if (!sameIdentifier) return [];
  return db
    .select({
      itemId: items.id,
      name: items.name,
      condition: items.condition,
      components: items.components,
      soldDate: saleResults.soldDate,
      channel: saleResults.channel,
      amount: saleResults.amount,
      costTotal: saleResults.costTotal,
    })
    .from(saleResults)
    .innerJoin(items, eq(items.id, saleResults.itemId))
    .where(
      and(
        live(isDemo),
        eq(items.category, item.category),
        sql`${items.id} <> ${item.id}`,
        sameIdentifier,
      ),
    )
    .orderBy(desc(saleResults.soldDate), desc(saleResults.id))
    .limit(20)
    .all();
}

/**
 * 같은 식별자(ISBN·모델명)로 등록한 다른 물건 중 아직 판매 결과가 없는 것(현재 모드, 휴지통 제외).
 * 같은 물건을 두 번 등록했는지 알아차리게 할 뿐 막지 않는다(같은 책을 두 권 가질 수 있다).
 */
export function listSameIdentifierItems(db: Db, isDemo: boolean, item: Pick<Item, "id" | "category" | "identifier">) {
  const sameIdentifier = matchingItemIdentifier(item);
  if (!sameIdentifier) return [];
  return db
    .select({ id: items.id, name: items.name, status: items.status, condition: items.condition })
    .from(items)
    .leftJoin(saleResults, eq(saleResults.itemId, items.id))
    .where(
      and(
        live(isDemo),
        isNull(saleResults.id),
        eq(items.category, item.category),
        sql`${items.id} <> ${item.id}`,
        sameIdentifier,
      ),
    )
    .orderBy(asc(items.id))
    .limit(20)
    .all();
}

export function deleteSaleResult(
  db: Db,
  isDemo: boolean,
  itemId: number,
  expectedRevision: string,
  statusAfter: ItemStatus,
): { ok: true } | SaleResultFailure {
  return db.transaction((tx): { ok: true } | SaleResultFailure => {
    if (!getItem(tx, isDemo, itemId)) return { ok: false, reason: "ITEM_MISSING" };
    const result = getSaleResult(tx, itemId);
    if (!result || saleResultRevision(result) !== expectedRevision) return { ok: false, reason: "RESULT_CHANGED" };

    tx.delete(saleResults).where(eq(saleResults.id, result.id)).run();
    tx.update(items)
      .set({ status: statusAfter, saleResultGeneration: sql`${items.saleResultGeneration} + 1`, updatedAt: now })
      .where(and(eq(items.id, itemId), live(isDemo)))
      .run();
    return { ok: true };
  }, { behavior: "immediate" });
}

// ---- 받은 제안 ----

/** 받은 날짜 최신순. */
export function listOffers(db: Db, itemId: number) {
  return db.select().from(offers).where(eq(offers.itemId, itemId)).orderBy(desc(offers.receivedDate), desc(offers.id)).all();
}

export function insertOffer(db: Db, itemId: number, v: ValidOfferInput): number {
  return db.insert(offers).values({ ...v, itemId }).returning({ id: offers.id }).get().id;
}

type OfferStateExpectation = {
  readonly id: number;
  readonly itemId: number;
  readonly expectedStatus: OfferStatus;
};

function matchingOffer(db: Db, isDemo: boolean, expected: OfferStateExpectation) {
  return and(
    eq(offers.id, expected.id),
    eq(offers.itemId, expected.itemId),
    eq(offers.status, expected.expectedStatus),
    inArray(offers.itemId, db.select({ id: items.id }).from(items).where(and(eq(items.id, expected.itemId), live(isDemo)))),
  );
}

export function setOfferStatus(db: Db, isDemo: boolean, change: OfferStateExpectation & { readonly status: OfferStatus }): boolean {
  return db.update(offers).set({ status: change.status, updatedAt: now }).where(matchingOffer(db, isDemo, change)).run().changes === 1;
}

export function deleteOffer(db: Db, isDemo: boolean, expected: OfferStateExpectation): boolean {
  return db.delete(offers).where(matchingOffer(db, isDemo, expected)).run().changes === 1;
}

// ---- 내 판매글에 올린 가격 ----

/** 올린 날짜순(같은 날은 적은 순서). */
export function listPostedPrices(db: Db, itemId: number) {
  return db.select().from(postedPrices).where(eq(postedPrices.itemId, itemId)).orderBy(asc(postedPrices.postedDate), asc(postedPrices.id)).all();
}

export function insertPostedPrice(db: Db, itemId: number, v: ValidPostedPriceInput): number {
  return db.insert(postedPrices).values({ ...v, itemId }).returning({ id: postedPrices.id }).get().id;
}

export function getPostedPrice(db: Db, isDemo: boolean, itemId: number, id: number) {
  const owner = db.select({ id: items.id }).from(items).where(live(isDemo));
  return db.select().from(postedPrices)
    .where(and(eq(postedPrices.id, id), eq(postedPrices.itemId, itemId), inArray(postedPrices.itemId, owner))).get();
}

export function postedPriceRevision(row: PostedPrice): string {
  return createHash("sha256").update(JSON.stringify([row.id, row.itemId, row.postedDate, row.amount, row.channel, row.memo, row.updatedAt])).digest("hex");
}

/** 본 기록을 같은 자리에서 고치거나(value가 null이면) 삭제한다. 같은 날 기록의 입력 순서는 ID를 따른다. */
export function changePostedPrice(db: Db, isDemo: boolean, itemId: number, id: number, revision: string, value: ValidPostedPriceInput | null) {
  return db.transaction(tx => {
    const current = getPostedPrice(tx, isDemo, itemId, id);
    if (!current) return "NOT_FOUND" as const;
    if (postedPriceRevision(current) !== revision) return "CHANGED" as const;
    if (value === null) tx.delete(postedPrices).where(eq(postedPrices.id, id)).run();
    else tx.update(postedPrices).set({ ...value, updatedAt: now }).where(eq(postedPrices.id, id)).run();
    return "SAVED" as const;
  }, { behavior: "immediate" });
}

/** 현재 모드의 물건별 올린 가격 기록(날짜순). 결과 돌아보기용. */
export function listPostedPricesByItem(db: Db, isDemo: boolean): Map<number, PostedPrice[]> {
  const rows = db
    .select({ p: postedPrices })
    .from(postedPrices)
    .innerJoin(items, eq(items.id, postedPrices.itemId))
    .where(live(isDemo))
    .orderBy(asc(postedPrices.postedDate), asc(postedPrices.id))
    .all();
  const map = new Map<number, PostedPrice[]>();
  for (const { p } of rows) {
    const list = map.get(p.itemId);
    if (list) list.push(p);
    else map.set(p.itemId, [p]);
  }
  return map;
}

// ---- 내 비용 묶음 ----

export function listCostPresets(db: Db, isDemo: boolean) {
  return db.select().from(costPresets).where(eq(costPresets.isDemo, isDemo)).orderBy(asc(costPresets.id)).all();
}

function getCostPreset(db: Db, isDemo: boolean, id: number) {
  return db.select().from(costPresets).where(and(eq(costPresets.id, id), eq(costPresets.isDemo, isDemo))).get();
}

export function libraryEditRevision(row: typeof costPresets.$inferSelect | typeof listingTemplates.$inferSelect): string {
  const content = "body" in row ? ["template", row.body] : ["preset", row.feeMode, row.feeAmount, row.feeRateBp,
    row.shipping, row.packing, row.transport, row.expectedMinutes];
  return createHash("sha256").update(JSON.stringify([row.id, row.isDemo, row.name, ...content])).digest("hex");
}

export type PresetSaveResult = { ok: true; id: number; revision: string } | { ok: false; reason: "DUPLICATE_NAME" | "NOT_FOUND" | "CHANGED" };

/** id가 있으면 고치고 없으면 만든다. 같은 모드에 같은 이름이 있으면 저장하지 않는다. */
export function saveCostPreset(db: Db, isDemo: boolean, id: number | null, v: ValidCostPreset, expectedRevision?: string): PresetSaveResult {
  return db.transaction((tx): PresetSaveResult => {
    const before = id === null ? undefined : getCostPreset(tx, isDemo, id);
    if (id !== null && !before) return { ok: false, reason: "NOT_FOUND" };
    if (before && expectedRevision !== undefined && libraryEditRevision(before) !== expectedRevision) return { ok: false, reason: "CHANGED" };
    const named = tx.select({ id: costPresets.id }).from(costPresets)
      .where(and(eq(costPresets.isDemo, isDemo), eq(costPresets.name, v.name))).get();
    if (named && named.id !== id) return { ok: false, reason: "DUPLICATE_NAME" };
    const saved = id === null
      ? tx.insert(costPresets).values({ ...v, isDemo }).returning().get()
      : tx.update(costPresets).set({ ...v, updatedAt: now }).where(and(eq(costPresets.id, id), eq(costPresets.isDemo, isDemo))).returning().get();
    return { ok: true, id: saved.id, revision: libraryEditRevision(saved) };
  }, { behavior: "immediate" });
}

export function deleteCostPreset(db: Db, isDemo: boolean, id: number, expectedRevision?: string): boolean {
  return db.transaction(tx => {
    const before = getCostPreset(tx, isDemo, id);
    if (!before || (expectedRevision !== undefined && libraryEditRevision(before) !== expectedRevision)) return false;
    tx.delete(costPresets).where(and(eq(costPresets.id, id), eq(costPresets.isDemo, isDemo))).run();
    return true;
  }, { behavior: "immediate" });
}

// ---- 판매글 템플릿 ----

export function listTemplates(db: Db, isDemo: boolean) {
  return db.select().from(listingTemplates).where(eq(listingTemplates.isDemo, isDemo)).orderBy(asc(listingTemplates.id)).all();
}

export function getTemplate(db: Db, isDemo: boolean, id: number) {
  return db.select().from(listingTemplates).where(and(eq(listingTemplates.id, id), eq(listingTemplates.isDemo, isDemo))).get();
}

export type TemplateSaveResult = { ok: true; id: number; revision: string } | { ok: false; reason: "DUPLICATE_NAME" | "NOT_FOUND" | "CHANGED" };

/** id가 있으면 고치고 없으면 만든다. 같은 모드에 같은 이름이 있으면 저장하지 않는다. */
export function saveTemplate(db: Db, isDemo: boolean, id: number | null, v: { name: string; body: string }, expectedRevision?: string): TemplateSaveResult {
  return db.transaction((tx): TemplateSaveResult => {
    const before = id === null ? undefined : getTemplate(tx, isDemo, id);
    if (id !== null && !before) return { ok: false, reason: "NOT_FOUND" };
    if (before && expectedRevision !== undefined && libraryEditRevision(before) !== expectedRevision) return { ok: false, reason: "CHANGED" };
    const named = tx.select({ id: listingTemplates.id }).from(listingTemplates)
      .where(and(eq(listingTemplates.isDemo, isDemo), eq(listingTemplates.name, v.name))).get();
    if (named && named.id !== id) return { ok: false, reason: "DUPLICATE_NAME" };
    const saved = id === null
      ? tx.insert(listingTemplates).values({ ...v, isDemo }).returning().get()
      : tx.update(listingTemplates).set({ ...v, updatedAt: now }).where(and(eq(listingTemplates.id, id), eq(listingTemplates.isDemo, isDemo))).returning().get();
    return { ok: true, id: saved.id, revision: libraryEditRevision(saved) };
  }, { behavior: "immediate" });
}

export function deleteTemplate(db: Db, isDemo: boolean, id: number, expectedRevision?: string): boolean {
  return db.transaction(tx => {
    const before = getTemplate(tx, isDemo, id);
    if (!before || (expectedRevision !== undefined && libraryEditRevision(before) !== expectedRevision)) return false;
    tx.delete(listingTemplates).where(and(eq(listingTemplates.id, id), eq(listingTemplates.isDemo, isDemo))).run();
    return true;
  }, { behavior: "immediate" });
}

// ---- 사용자 설정 ----

/** 현재 모드의 시간당 가치(원/시간). 저장한 적 없거나 비워 두면 null(모름). */
export function getTimeValuePerHour(db: Db, isDemo: boolean): number | null {
  return (
    db.select({ v: userSettings.timeValuePerHour }).from(userSettings).where(eq(userSettings.isDemo, isDemo)).get()?.v ?? null
  );
}

export function setTimeValuePerHour(db: Db, isDemo: boolean, value: number | null, expected?: number | null) {
  return db.transaction(tx => {
    const current = getTimeValuePerHour(tx, isDemo);
    if (current === value) return { saved: true, current };
    if (expected !== undefined && expected !== current) return { saved: false, current };
    tx.insert(userSettings)
      .values({ isDemo, timeValuePerHour: value })
      .onConflictDoUpdate({ target: userSettings.isDemo, set: { timeValuePerHour: value, updatedAt: now } })
      .run();
    return { saved: true, current: value };
  }, { behavior: "immediate" });
}

// ---- 가져오기 API 접근 설정(실제 모드 행에만 둔다) ----

export type ImportSettings = { tokenHash: string | null; tokenCreatedAt: string | null; tokenGeneration: number; extensionId: string | null };

export function getImportSettings(db: Db): ImportSettings {
  const r = db.select().from(userSettings).where(eq(userSettings.isDemo, false)).get();
  return {
    tokenHash: r?.importTokenHash ?? null,
    tokenCreatedAt: r?.importTokenCreatedAt ?? null,
    tokenGeneration: r?.importTokenGeneration ?? 0,
    extensionId: r?.importExtensionId ?? null,
  };
}

/** 화면에서 확인한 토큰만 교체·폐기한다. 적용된 세대 번호를, 오래된 요청이면 null을 돌려준다. */
export function setImportTokenHash(db: Db, hash: string | null, expectedGeneration?: number): number | null {
  return db.transaction(tx => {
    const current = getImportSettings(tx).tokenGeneration;
    if (expectedGeneration !== undefined && expectedGeneration !== current) return null;
    const next = current + 1;
    const set = { importTokenHash: hash, importTokenCreatedAt: hash ? now : null, importTokenGeneration: next };
    tx.insert(userSettings).values({ isDemo: false, ...set })
      .onConflictDoUpdate({ target: userSettings.isDemo, set: { ...set, updatedAt: now } }).run();
    return next;
  }, { behavior: "immediate" });
}

export function setImportExtensionId(db: Db, extensionId: string | null, expected: string | null) {
  return db.transaction(tx => {
    const current = getImportSettings(tx).extensionId;
    if (current === extensionId) return { saved: true, current };
    if (current !== expected) return { saved: false, current };
    tx.insert(userSettings)
      .values({ isDemo: false, importExtensionId: extensionId })
      .onConflictDoUpdate({ target: userSettings.isDemo, set: { importExtensionId: extensionId, updatedAt: now } })
      .run();
    return { saved: true, current: extensionId };
  }, { behavior: "immediate" });
}

// ---- 배분 ----

export type TriageCandidate = {
  item: Item;
  scenarios: CostScenario[];
  /** 시나리오가 기준으로 삼은 가격 자료(남아 있는 것만). basisIssues 확인용. */
  basisRecords: PriceRecord[];
};

const unsoldStatus = inArray(items.status, ["OWNED", "LISTED"]);

/** 현재 모드에서 아직 팔지 않은(보유 중·판매 중) 물건과 그 시나리오·기준 자료. */
export function listTriageCandidates(db: Db, isDemo: boolean): TriageCandidate[] {
  const scope = and(live(isDemo), unsoldStatus);
  const its = db.select().from(items).where(scope).orderBy(asc(items.id)).all();
  if (its.length === 0) return [];
  const ids = db.select({ id: items.id }).from(items).where(scope);
  const scopedScenarios = inArray(costScenarios.itemId, ids);
  const scs = db.select().from(costScenarios).where(scopedScenarios).orderBy(asc(costScenarios.id)).all();
  const basisIds = db.select({ id: costScenarios.basisPriceRecordId }).from(costScenarios).where(scopedScenarios);
  const recs = db.select().from(priceRecords).where(and(inArray(priceRecords.id, basisIds), eq(priceRecords.isDemo, isDemo), livePrice)).all();
  const scsBy = byItem(scs);
  const recsBy = byItem(recs);
  return its.map((item) => ({
    item,
    scenarios: scsBy.get(item.id) ?? [],
    basisRecords: recsBy.get(item.id) ?? [],
  }));
}

// ---- 자료 점검 ----

/** 현재 모드에서 아직 팔지 않은 물건과 그 가격 자료·시나리오 전체. */
export function listCheckupSources(db: Db, isDemo: boolean) {
  const scope = and(live(isDemo), unsoldStatus);
  const its = db.select().from(items).where(scope).orderBy(asc(items.id)).all();
  if (its.length === 0) return [];
  const ids = db.select({ id: items.id }).from(items).where(scope);
  const prices = db
    .select()
    .from(priceRecords)
    .where(and(inArray(priceRecords.itemId, ids), eq(priceRecords.isDemo, isDemo), livePrice))
    .all();
  const scs = db.select().from(costScenarios).where(inArray(costScenarios.itemId, ids)).orderBy(asc(costScenarios.id)).all();
  const offerRows = db.select().from(offers).where(inArray(offers.itemId, ids)).all();
  const pricesBy = byItem(prices);
  const scsBy = byItem(scs);
  const offersBy = byItem(offerRows);
  const posted = listPostedPricesByItem(db, isDemo);
  return its.map((item) => ({
    item,
    prices: pricesBy.get(item.id) ?? [],
    scenarios: scsBy.get(item.id) ?? [],
    offers: offersBy.get(item.id) ?? [],
    posted: posted.get(item.id) ?? [],
  }));
}

// ---- 데모 ----

export function countDemoItems(db: Db): number {
  return db.select({ n: sql<number>`count(*)` }).from(items).where(eq(items.isDemo, true)).get()!.n;
}

/** 데모 자료만 지운다(가격·시나리오·판매 결과는 FK cascade로 함께 삭제). 데모 설정도 함께 비운다. */
export function clearDemo(db: Db): void {
  db.delete(items).where(eq(items.isDemo, true)).run();
  db.delete(userSettings).where(eq(userSettings.isDemo, true)).run();
  db.delete(listingTemplates).where(eq(listingTemplates.isDemo, true)).run();
  db.delete(costPresets).where(eq(costPresets.isDemo, true)).run();
}

// ---- 전체 내보내기 ----

/** 현재 모드의 물건 전체와 딸린 자료. 다른 모드의 자료는 섞이지 않는다. */
export function listFullExportSources(db: Db, isDemo: boolean) {
  const its = db.select().from(items).where(live(isDemo)).orderBy(asc(items.id)).all();
  if (its.length === 0) return [];
  const ids = db.select({ id: items.id }).from(items).where(live(isDemo));
  const prices = db
    .select()
    .from(priceRecords)
    .where(and(inArray(priceRecords.itemId, ids), eq(priceRecords.isDemo, isDemo), livePrice))
    .orderBy(asc(priceRecords.id))
    .all();
  const scs = db.select().from(costScenarios).where(inArray(costScenarios.itemId, ids)).orderBy(asc(costScenarios.id)).all();
  const results = db.select().from(saleResults).where(inArray(saleResults.itemId, ids)).all();
  const posted = listPostedPricesByItem(db, isDemo);
  const offerRows = db.select().from(offers).where(inArray(offers.itemId, ids)).orderBy(asc(offers.receivedDate), asc(offers.id)).all();
  // 이전 값: 가격 자료 번호를 하나하나 넘기지 않고(자료가 많으면 SQL 변수 한도에 걸린다) 같은 조건으로 묶어 읽는다.
  const histRows = db
    .select({ h: priceHistory })
    .from(priceHistory)
    .innerJoin(priceRecords, eq(priceRecords.id, priceHistory.priceRecordId))
    .innerJoin(items, eq(items.id, priceRecords.itemId))
    .where(and(live(isDemo), eq(priceRecords.isDemo, isDemo), livePrice))
    .orderBy(asc(priceHistory.checkedDate), asc(priceHistory.id))
    .all()
    .map((r) => r.h);
  const history = new Map<number, PriceHistoryRow[]>();
  for (const h of histRows) {
    const list = history.get(h.priceRecordId);
    if (list) list.push(h);
    else history.set(h.priceRecordId, [h]);
  }
  const pricesBy = byItem(prices);
  const scsBy = byItem(scs);
  const resultBy = new Map(results.map((r) => [r.itemId, r]));
  const offersBy = byItem(offerRows);
  const photos = listPhotosByItem(db, isDemo);
  return its.map((item) => ({
    item,
    prices: pricesBy.get(item.id) ?? [],
    history,
    scenarios: scsBy.get(item.id) ?? [],
    saleResult: resultBy.get(item.id),
    offers: offersBy.get(item.id) ?? [],
    postedPrices: posted.get(item.id) ?? [],
    photos: photos.get(item.id) ?? [],
  }));
}
