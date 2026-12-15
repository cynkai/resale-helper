"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb, getSqlite, resolveDbPath, type Db } from "@/lib/db/client";
import { createSnapshot, deleteSnapshot, snapshotPath } from "@/lib/db/snapshots";
import { validateBackup } from "@/lib/db/backup";
import { checkDbHealth, type HealthReport } from "@/lib/db/health";
import { clearImportEvents } from "@/lib/import/events";
import { saveScenarioWithBasis } from "@/lib/db/scenario-save";
import { inventoryListContext, MAX_BULK_ITEMS } from "@/lib/db/inventory";
import { seedDemo } from "@/lib/db/demo-seed";
import { deletePhoto, insertPhoto, movePhotoToPosition } from "@/lib/db/photos";
import { PHOTO_ERROR_MESSAGE, PHOTO_MAX_BYTES } from "@/lib/domain/photo";
import { processPhoto } from "@/lib/photos/process";
import * as repo from "@/lib/db/repo";
import { processCsvImport, readCsvUpload, type CsvImportState } from "@/lib/db/csv-import";
import { LISTING_CONFLICT_MESSAGE } from "@/lib/domain/compare";
import { ITEM_FIELDS, validateItemInput, type ItemInputRaw } from "@/lib/domain/item-input";
import { parseAmount, parsePercentToBp } from "@/lib/domain/money";
import { itemDetailHref, withInventoryList } from "@/lib/domain/next-step";
import { readPriceView, withPriceView } from "@/lib/domain/price-view";
import { isValidYmd, PRICE_FIELDS, validatePriceInput, type PriceInputRaw } from "@/lib/domain/price-input";
import { validateCostPreset } from "@/lib/domain/cost-preset";
import { validateTemplateInput } from "@/lib/domain/listing-template";
import { validatePostedPriceInput, type ValidPostedPriceInput } from "@/lib/domain/posted-price";
import { OFFER_STATUSES, validateOfferInput } from "@/lib/domain/offer";
import { COST_KEYS, resolveActualCostTotal } from "@/lib/domain/review";
import { CHANNEL_MAX } from "@/lib/domain/scenario";
import { validateTimeValue } from "@/lib/domain/settings-input";
import { ITEM_STATUSES, SALE_METHODS, type ItemStatus, type SaleMethod } from "@/lib/domain/types";
import { generateImportToken, isValidExtensionId } from "@/lib/import/access";
import { isDemoMode, MODE_COOKIE } from "@/lib/mode";
import { todayYmd } from "@/lib/today";

export type FormState = {
  errors?: Record<string, string>;
  message?: string;
  ok?: boolean;
  stale?: boolean;
  values?: Record<string, string>;
};

function s(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

function values(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$")) out[k] = v;
  return out;
}

function intId(raw: string): number | null {
  return /^\d{1,12}$/.test(raw) ? Number(raw) : null;
}

function formModeConflict(fd: FormData, isDemo: boolean, field = "formMode"): FormState | null {
  const openedMode = s(fd, field);
  if (openedMode === (isDemo ? "demo" : "real")) return null;
  if (openedMode !== "demo" && openedMode !== "real") {
    return { message: "작성할 때의 사용 모드를 확인할 수 없습니다. 입력 내용을 복사한 뒤 화면을 다시 열어 주세요.", values: values(fd) };
  }
  const original = openedMode === "demo" ? "데모 모드" : "실제 사용 모드";
  return {
    message: `사용 모드가 바뀌어 저장하지 않았습니다. 입력한 내용은 이 화면에 남아 있습니다. 다른 탭에서 ${original}로 돌아간 뒤 다시 저장해 주세요.`,
    values: values(fd),
  };
}

async function requireItem(rawId: string) {
  const id = intId(rawId);
  const isDemo = await isDemoMode();
  const item = id === null ? undefined : repo.getItem(getDb(), isDemo, id);
  if (!item) throw new Error("물건을 찾을 수 없습니다.");
  return { item, isDemo, db: getDb() };
}

// ---- 물건 ----

export async function saveItemAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const raw: ItemInputRaw = {};
  for (const f of ITEM_FIELDS) raw[f] = s(fd, f);
  const result = validateItemInput(raw, todayYmd());
  if (!result.ok) return { errors: result.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };

  const db = getDb();
  const isDemo = await isDemoMode();
  const idRaw = s(fd, "id");
  const editRevision = s(fd, "editRevision");
  let id: number;
  if (idRaw !== "" || editRevision !== "") {
    const existingId = intId(idRaw);
    const missing = "물건을 찾을 수 없어 저장하지 않았습니다. 현재 사용 모드나 휴지통을 확인해 주세요.";
    if (existingId === null) return { message: missing, values: values(fd) };
    const saved = repo.updateItem(db, isDemo, existingId, result.value, editRevision);
    if (!saved.ok) return saved.reason === "CHANGED"
      ? { stale: true, message: "다른 탭에서 물건 정보가 바뀌었습니다. 입력한 내용은 이 화면에 남아 있습니다.", values: values(fd) }
      : { message: missing, values: values(fd) };
    id = existingId;
  } else {
    const conflict = formModeConflict(fd, isDemo, "newItemMode");
    if (conflict) return conflict;
    id = repo.createItem(db, isDemo, result.value);
  }
  revalidatePath("/");
  const { listQuery } = inventoryListContext(s(fd, "list"));
  redirect(itemDetailHref(id, listQuery));
}

export async function deleteItemAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = intId(s(fd, "itemId"));
  const db = getDb();
  const isDemo = await isDemoMode();
  const moved = id !== null && repo.bulkItems(db, isDemo, new Map([[id, s(fd, "editRevision")]]), "TRASH").done === 1;
  if (!moved && id !== null && repo.getItem(db, isDemo, id)) {
    return { stale: true, message: "물건 정보나 판매 기록이 바뀌어 휴지통으로 옮기지 않았습니다. 최신 내용을 확인해 주세요." };
  }
  const { listQuery } = inventoryListContext(s(fd, "list"));
  const back = new URLSearchParams(listQuery);
  back.set("trashed", moved ? "1" : "missing");
  revalidatePath("/");
  revalidatePath("/trash");
  revalidatePath("/triage");
  redirect(`/?${back}`);
}

// ---- 휴지통 ----

export async function restoreItemAction(fd: FormData): Promise<void> {
  const id = intId(s(fd, "itemId"));
  const restored = id !== null && repo.restoreItem(getDb(), await isDemoMode(), id, s(fd, "trashRevision"));
  finishTrashRestore(restored ? id : null);
}

export async function purgeItemAction(fd: FormData): Promise<void> {
  const id = intId(s(fd, "itemId"));
  const removed = id !== null && repo.purgeItem(getDb(), await isDemoMode(), id, s(fd, "trashRevision"));
  finishTrashPurge(removed);
}

export async function emptyTrashAction(fd: FormData): Promise<void> {
  const isDemo = await isDemoMode();
  let removed: number | null;
  try {
    removed = repo.emptyTrash(getDb(), isDemo, s(fd, "trashRevision"));
  } catch {
    redirect("/trash?failed=1");
  }
  revalidatePath("/trash");
  if (removed === null) redirect("/trash?changed=1");
  revalidatePath("/");
  redirect("/trash");
}

export async function restorePriceAction(fd: FormData): Promise<void> {
  const id = intId(s(fd, "priceId"));
  const itemId = id === null ? null : repo.restorePrice(getDb(), await isDemoMode(), id, s(fd, "trashRevision"));
  finishTrashRestore(itemId);
}

function finishTrashRestore(itemId: number | null): never {
  revalidatePath("/trash");
  if (itemId === null) redirect("/trash?changed=restore");
  revalidatePath("/");
  revalidatePath(`/items/${itemId}`);
  redirect("/trash");
}

export async function purgePriceAction(fd: FormData): Promise<void> {
  const id = intId(s(fd, "priceId"));
  const removed = id !== null && repo.purgePrice(getDb(), await isDemoMode(), id, s(fd, "trashRevision"));
  finishTrashPurge(removed);
}

function finishTrashPurge(removed: boolean): never {
  revalidatePath("/trash");
  redirect(removed ? "/trash" : "/trash?changed=row");
}

const BULK_ITEM_OPS = ["LISTED", "OWNED", "TRASH"] as const;

/** 목록에서 고른 물건을 한꺼번에 판매 중·보유 중으로 바꾸거나 휴지통으로 옮긴다. 결과는 목록 위에 알린다. */
export async function bulkItemsAction(fd: FormData): Promise<void> {
  const op = s(fd, "op") as (typeof BULK_ITEM_OPS)[number];
  // 돌아갈 목록 주소: 같은 화면의 검색 조건만(다른 주소로 보내지 않는다).
  const back = new URLSearchParams(s(fd, "back").replace(/^\?/, ""));
  for (const k of ["bulk", "done", "skipped"]) back.delete(k);
  if (!BULK_ITEM_OPS.includes(op)) redirect(`/?${back.toString()}`);
  // 선택한 행만 번호:확인값으로 받는다. 예전 화면의 번호만 있는 행도 한도와 건너뛴 수에 포함한다.
  const selected = new Map<number, string>();
  for (const value of fd.getAll("itemIds")) {
    if (typeof value !== "string") continue;
    const split = value.indexOf(":");
    const id = intId(split === -1 ? value : value.slice(0, split));
    if (id === null) continue;
    const revision = split === -1 ? "" : value.slice(split + 1);
    selected.set(id, selected.has(id) && selected.get(id) !== revision ? "" : revision);
  }
  if (selected.size > MAX_BULK_ITEMS) {
    back.set("bulk", "LIMIT");
  } else if (selected.size > 0) {
    const r = repo.bulkItems(getDb(), await isDemoMode(), selected, op);
    back.set("bulk", op);
    back.set("done", String(r.done));
    back.set("skipped", String(r.skipped));
    revalidatePath("/");
    revalidatePath("/triage");
    revalidatePath("/trash");
  }
  redirect(`/?${back.toString()}`);
}

/** 보유 중 ↔ 판매 중 빠른 변경. 판매 완료는 판매 결과 기록으로만 된다. */
export async function setItemStatusAction(fd: FormData): Promise<void> {
  const { item, isDemo, db } = await requireItem(s(fd, "itemId"));
  const status = s(fd, "status");
  if (status !== "OWNED" && status !== "LISTED") return;
  repo.setItemStatus(db, isDemo, item.id, status);
  revalidatePath(`/items/${item.id}`);
  revalidatePath("/");
  revalidatePath("/triage");
}

export async function duplicateItemAction(fd: FormData): Promise<void> {
  const { item, isDemo, db } = await requireItem(s(fd, "itemId"));
  const id = repo.duplicateItem(db, isDemo, item.id);
  if (id === null) throw new Error("물건을 찾을 수 없습니다.");
  revalidatePath("/");
  const { listQuery } = inventoryListContext(s(fd, "list"));
  redirect(withInventoryList(`/items/${id}/edit?copied=1`, listQuery));
}

// ---- 가격 자료 ----

export async function savePriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  const missing = "물건을 찾을 수 없어 저장하지 않았습니다. 현재 사용 모드를 확인해 주세요. 휴지통에 있다면 물건을 되살린 뒤 다시 저장해 주세요. 완전히 삭제했다면 입력 내용을 복사해 새 물건의 자료로 등록해 주세요.";
  if (itemId === null) return { values: values(fd), message: missing };
  const raw: PriceInputRaw = {};
  for (const f of PRICE_FIELDS) raw[f] = s(fd, f);
  // 폼에서 온 자료는 항상 직접 입력(MANUAL)이다. 클라이언트가 보낸 경로 값은 믿지 않는다.
  const result = validatePriceInput(raw, { route: "MANUAL", today: todayYmd() });
  if (!result.ok) return { errors: result.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };

  const priceIdRaw = s(fd, "priceId");
  const priceId = intId(priceIdRaw);
  const editRevision = s(fd, "editRevision");
  if (priceId === null && (priceIdRaw !== "" || editRevision !== "")) {
    return { values: values(fd), message: "수정할 가격 자료를 찾을 수 없어 저장하지 않았습니다." };
  }
  const saved = repo.saveManualPrice(getDb(), {
    itemId, isDemo: await isDemoMode(), targetRevision: s(fd, "targetRevision"), priceId, editRevision,
  }, result.value);
  if (!saved.ok) {
    switch (saved.reason) {
      case "ITEM_MISSING":
        return { values: values(fd), message: missing };
      case "ITEM_CHANGED":
        return { stale: true, message: "비교할 물건 정보가 바뀌어 가격 자료를 저장하지 않았습니다. 입력한 내용은 이 화면에 남아 있습니다. 최신 물건 정보를 확인해 주세요.", values: values(fd) };
      case "NOT_FOUND":
        return { values: values(fd), message: "가격 자료를 찾을 수 없어 저장하지 않았습니다. 휴지통에서 자료를 되살린 뒤 다시 저장해 주세요. 완전히 삭제했다면 입력 내용을 복사해 새 자료로 등록해 주세요." };
      case "CHANGED":
        return { stale: true, message: "다른 탭에서 가격 자료가 바뀌었습니다. 입력한 내용은 이 화면에 남아 있습니다.", values: values(fd) };
      case "CONFLICT":
        return { values: values(fd), message: LISTING_CONFLICT_MESSAGE };
      case "DUPLICATE":
        return {
          values: values(fd),
          message: saved.inTrash
            ? "같은 매물(출처 ID 또는 원문 URL이 같음)이 휴지통에 있습니다. 휴지통에서 되살리거나 완전히 지운 뒤 다시 넣어 주세요."
            : "이미 등록된 매물입니다(출처 ID 또는 원문 URL이 같음). 가격이 바뀌었다면 기존 자료를 수정해 주세요.",
        };
      default:
        return saved satisfies never;
    }
  }
  revalidatePath(`/items/${itemId}`);
  // "저장하고 하나 더": 같은 출처의 매물을 연달아 넣을 때 유형·출처·통화만 이어 준다(금액과 매물 번호는 이어 주지 않는다).
  const { listQuery } = inventoryListContext(s(fd, "list"));
  const view = readPriceView({ days: s(fd, "days"), sort: s(fd, "sort"), hide: s(fd, "hide") });
  if (priceId === null && s(fd, "again") === "1") {
    const q = new URLSearchParams({ saved: "1", type: result.value.priceType, source: result.value.sourceName, currency: result.value.currency });
    if (listQuery) q.set("list", listQuery);
    redirect(withPriceView(`/items/${itemId}/prices/new?${q}`, view));
  }
  redirect(`${withPriceView(itemDetailHref(itemId, listQuery), view)}#prices`);
}

export async function deletePriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { item, db } = await requireItem(s(fd, "itemId"));
  const priceId = intId(s(fd, "priceId"));
  const revision = s(fd, "deleteRevision");
  if (priceId === null || !/^[a-f0-9]{64}$/.test(revision)) {
    return { message: "삭제할 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 확인해 주세요." };
  }
  const result = repo.deleteReviewedPrices(db, item, [{ id: priceId, revision }]);
  revalidatePath(`/items/${item.id}`);
  return result.ok
    ? { ok: true, message: "가격 자료를 휴지통으로 옮겼습니다." }
    : { message: "다른 탭에서 가격 자료가 바뀌거나 삭제되어 삭제하지 않았습니다. 갱신된 금액·출처·확인일·비교 포함 여부를 확인하고 삭제할 자료만 다시 눌러 주세요." };
}

/** 가격이 그대로인 것을 출처에서 다시 확인했을 때 확인일만 오늘로 바꾼다. */
export async function recheckPriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { item, db } = await requireItem(s(fd, "itemId"));
  const priceId = intId(s(fd, "priceId"));
  const revision = s(fd, "editRevision");
  if (priceId === null || !/^[a-f0-9]{64}$/.test(revision)) {
    return { message: "확인할 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 확인해 주세요." };
  }
  const result = repo.recheckReviewedPrices(db, item, [{ id: priceId, revision }], todayYmd());
  revalidatePath(`/items/${item.id}`);
  revalidatePath("/checkup");
  return result.ok
    ? { ok: true, message: result.updated ? "확인일을 오늘로 바꿨습니다." : "이미 오늘 이후 확인한 자료여서 확인일을 유지했습니다." }
    : { message: "다른 탭에서 가격 자료가 바뀌거나 삭제되어 확인일을 바꾸지 않았습니다. 갱신된 금액·출처·확인일을 확인하고, 출처에서 다시 확인한 뒤 눌러 주세요." };
}

export async function togglePriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { item, db } = await requireItem(s(fd, "itemId"));
  const priceId = intId(s(fd, "priceId"));
  const revision = s(fd, "comparisonRevision");
  const include = s(fd, "include");
  if (priceId === null || !/^[a-f0-9]{64}$/.test(revision) || !["0", "1"].includes(include)) {
    return { message: "비교 포함 여부를 바꿀 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 확인해 주세요." };
  }
  const result = repo.setReviewedPricesIncluded(db, item, [{ id: priceId, revision }], include === "1");
  revalidatePath(`/items/${item.id}`);
  return result.ok
    ? { ok: true, message: result.updated ? (include === "1" ? "가격 자료를 비교에 다시 포함했습니다." : "가격 자료를 비교에서 뺐습니다.") : "이미 요청한 비교 포함 여부여서 그대로 두었습니다." }
    : { message: "다른 탭에서 가격 자료가 바뀌거나 삭제되어 비교 포함 여부를 바꾸지 않았습니다. 갱신된 금액·출처·확인일을 확인하고 다시 눌러 주세요." };
}

const BULK_PRICE_OPS = ["EXCLUDE", "INCLUDE", "DELETE", "RECHECK"] as const;
/** 한 번에 고를 수 있는 자료 수(입력 실수·남용 방지). */
const MAX_BULK_PRICES = 1000;

/** 고른 가격 자료를 한꺼번에 비교에서 빼기·다시 포함·오늘 다시 확인함·삭제. 유형이나 금액은 바꾸지 않는다. */
export async function bulkPriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { item, db } = await requireItem(s(fd, "itemId"));
  const op = s(fd, "op") as (typeof BULK_PRICE_OPS)[number];
  if (!BULK_PRICE_OPS.includes(op)) return {};
  const parsedIds = fd.getAll("priceIds").map((v) => (typeof v === "string" ? intId(v) : null));
  if ((op === "INCLUDE" || op === "EXCLUDE") && parsedIds.some((id) => id === null)) {
    return { message: "선택한 자료 정보가 올바르지 않습니다. 화면을 새로 고친 뒤 다시 선택해 주세요." };
  }
  const ids = [...new Set(parsedIds)].filter((v): v is number => v !== null);
  if (ids.length === 0 || ids.length > MAX_BULK_PRICES) return { message: "처리할 자료를 선택해 주세요(최대 1,000건)." };
  if (op === "DELETE") {
    const selected = ids.map((id) => ({ id, revision: s(fd, `deleteRevision-${id}`) }));
    if (selected.some(({ revision }) => !/^[a-f0-9]{64}$/.test(revision))) {
      return { message: "삭제할 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 선택해 주세요." };
    }
    const result = repo.deleteReviewedPrices(db, item, selected);
    revalidatePath(`/items/${item.id}`);
    return result.ok
      ? { ok: true, message: `${result.deleted}건의 가격 자료를 휴지통으로 옮겼습니다.` }
      : { message: "선택한 가격 자료 중 다른 탭에서 바뀌거나 삭제된 자료가 있어 한 건도 휴지통으로 옮기지 않았습니다. 갱신된 금액·출처·확인일·비교 포함 여부를 확인하고 삭제할 자료만 선택해 다시 눌러 주세요." };
  } else if (op === "RECHECK") {
    const selected = ids.map((id) => ({ id, revision: s(fd, `revision-${id}`) }));
    if (selected.some(({ revision }) => !/^[a-f0-9]{64}$/.test(revision))) {
      return { message: "확인할 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 선택해 주세요." };
    }
    const result = repo.recheckReviewedPrices(db, item, selected, todayYmd());
    revalidatePath(`/items/${item.id}`);
    revalidatePath("/checkup");
    return result.ok
      ? { ok: true, message: `${result.updated}건의 확인일을 오늘로 바꿨습니다. 이미 오늘 이후 확인한 자료는 그대로 두었습니다.` }
      : { message: "선택한 자료가 다른 탭에서 바뀌거나 삭제되어 선택한 모든 자료의 확인일을 바꾸지 않았습니다. 갱신된 금액·출처·확인일을 살펴보고 출처에서 다시 확인한 자료만 선택해 다시 눌러 주세요." };
  }
  const selected = ids.map((id) => ({ id, revision: s(fd, `revision-${id}`) }));
  if (selected.some(({ revision }) => !/^[a-f0-9]{64}$/.test(revision))) {
    return { message: "비교 포함 여부를 바꿀 자료 정보가 없습니다. 화면을 새로 고친 뒤 다시 선택해 주세요." };
  }
  const result = repo.setReviewedPricesIncluded(db, item, selected, op === "INCLUDE");
  revalidatePath(`/items/${item.id}`);
  return result.ok
    ? { ok: true, message: `${result.updated}건의 비교 포함 여부를 바꿨습니다. 이미 요청한 상태인 자료는 그대로 두었습니다.` }
    : { message: "선택한 가격 자료 중 다른 탭에서 바뀌거나 삭제된 자료가 있어 한 건도 비교 포함 여부를 바꾸지 않았습니다. 갱신된 금액·출처·확인일을 확인하고 자료를 다시 선택해 주세요." };
}

export type { CsvImportState } from "@/lib/db/csv-import";

export async function importCsvAction(_prev: CsvImportState, fd: FormData): Promise<CsvImportState> {
  const upload = await readCsvUpload(fd);
  if ("headerError" in upload) return upload;
  const itemId = intId(s(fd, "itemId"));
  if (itemId === null) return { headerError: "가격 자료를 넣을 물건을 찾을 수 없습니다." };
  const isDemo = await isDemoMode();
  const targetRevision = s(fd, "targetRevision");
  const result = processCsvImport(getDb(), { kind: "prices", itemId, isDemo, targetRevision }, upload, todayYmd());
  if (result.imported) revalidatePath(`/items/${itemId}`);
  return result;
}

/** 물건 목록 CSV 가져오기. 실제 사용 모드에서만 받는다(데모 자료와 섞이지 않게). */
export async function importItemsCsvAction(_prev: CsvImportState, fd: FormData): Promise<CsvImportState> {
  const upload = await readCsvUpload(fd);
  if ("headerError" in upload) return upload;
  const isDemo = await isDemoMode();
  const result = processCsvImport(getDb(), { kind: "items", isDemo }, upload, todayYmd());
  if (result.imported) revalidatePath("/");
  return result;
}

// ---- 비용 시나리오 ----

function optionalWon(raw: string, field: string, errors: Record<string, string>): number | null {
  if (raw.trim() === "") return null; // 빈칸 = 모름 (0원과 다름)
  const r = parseAmount(raw, "KRW");
  if (!r.ok) {
    errors[field] = r.error;
    return null;
  }
  return r.minor;
}

function optionalMinutes(raw: string, field: string, errors: Record<string, string>): number | null {
  if (raw.trim() === "") return null;
  if (!/^\d{1,6}$/.test(raw.trim())) {
    errors[field] = "분 단위 정수로 입력해 주세요.";
    return null;
  }
  return Number(raw.trim());
}

export async function saveScenarioAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  if (itemId === null) return { message: "물건을 찾을 수 없습니다.", values: values(fd) };
  const method = s(fd, "method") as SaleMethod;
  if (!SALE_METHODS.includes(method)) return { message: "판매 방식이 올바르지 않습니다." };
  const errors: Record<string, string> = {};
  const idRaw = s(fd, "scenarioId");
  const scenarioId = intId(idRaw);
  if (idRaw !== "" && scenarioId === null) return { message: "고치려는 계산을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.", values: values(fd) };
  const channel = s(fd, "channel").trim();
  if (channel.length > CHANNEL_MAX) errors.channel = `${CHANNEL_MAX}자 이내로 입력해 주세요.`;

  // 기준 금액: 가격 자료를 고르면 서버가 그 자료의 금액을 사용한다(화면에서 보낸 금액은 무시).
  let saleAmount = 0;
  const basisRaw = s(fd, "basisPriceRecordId");
  if (basisRaw === "") {
    const a = parseAmount(s(fd, "saleAmount"), "KRW");
    if (!a.ok) errors.saleAmount = a.error;
    else if (a.minor <= 0) errors.saleAmount = "금액은 0보다 커야 합니다.";
    else saleAmount = a.minor;
  }

  const feeMode = s(fd, "feeMode") === "RATE" ? "RATE" : "AMOUNT";
  let feeAmount: number | null = null;
  let feeRateBp: number | null = null;
  if (feeMode === "RATE") {
    const raw = s(fd, "feeRate");
    if (raw.trim() !== "") {
      const p = parsePercentToBp(raw);
      if (!p.ok) errors.feeRate = p.error;
      else feeRateBp = p.bp;
    }
  } else {
    feeAmount = optionalWon(s(fd, "feeAmount"), "feeAmount", errors);
  }
  const shipping = optionalWon(s(fd, "shipping"), "shipping", errors);
  const packing = optionalWon(s(fd, "packing"), "packing", errors);
  const transport = optionalWon(s(fd, "transport"), "transport", errors);
  const expectedMinutes = optionalMinutes(s(fd, "expectedMinutes"), "expectedMinutes", errors);
  const memo = s(fd, "memo").trim().slice(0, 500) || null;

  if (Object.keys(errors).length > 0) return { errors, values: values(fd), message: "입력 내용을 확인해 주세요." };

  const isDemo = await isDemoMode();
  const confirmed = s(fd, "basisConfirmed") === "1";
  let result: ReturnType<typeof saveScenarioWithBasis>;
  try {
    result = saveScenarioWithBasis(getDb(), { itemId, isDemo, method, scenarioId, expectedRevision: s(fd, "scenarioRevision") }, {
      channel,
      basis: basisRaw === ""
        ? { kind: "manual", confirmed }
        : { kind: "record", id: intId(basisRaw), revision: s(fd, "basisRevision"), confirmed },
      saleAmount,
      feeMode,
      feeAmount,
      feeRateBp,
      shipping,
      packing,
      transport,
      expectedMinutes,
      memo,
    }, todayYmd());
  } catch {
    return { message: "계산을 저장하지 못했습니다. 입력을 유지했으니 다시 시도해 주세요.", values: values(fd) };
  }
  if (!result.ok) {
    if (result.refresh) revalidatePath(`/items/${itemId}`);
    return {
      errors: result.field ? { [result.field]: result.message } : undefined,
      stale: result.stale,
      message: result.field ? "입력 내용을 확인해 주세요." : result.message,
      values: values(fd),
    };
  }
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/triage");
  // 제출한 값을 그대로 돌려줘 저장 후에도 폼이 입력값을 유지하게 한다(React의 폼 자동 초기화 대비).
  return { ok: true, message: "저장했습니다.", values: { ...values(fd), scenarioId: String(result.id), scenarioRevision: result.revision, removalRevision: result.removalRevision } };
}

export async function chooseMethodAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  const idRaw = s(fd, "scenarioId");
  const scenarioId = intId(idRaw);
  if (itemId === null || (idRaw !== "" && scenarioId === null)) return { message: "고른 계산을 찾을 수 없습니다." };
  const db = getDb();
  const isDemo = await isDemoMode();
  if (!repo.getItem(db, isDemo, itemId)) return { message: "물건을 찾을 수 없습니다. 휴지통이나 현재 사용 모드를 확인해 주세요." };
  try {
    if (!repo.setChosenMethod(db, isDemo, itemId, scenarioId, todayYmd(), s(fd, "scenarioRevision"), s(fd, "choiceRevision"))) {
      return { stale: true, message: "다른 화면에서 판매 결과, 방법 또는 계산이 바뀌었습니다. 최신 금액과 비용, 선택한 방법을 확인한 뒤 다시 선택해 주세요." };
    }
  } catch {
    return { stale: true, message: "판매 방법을 저장하지 못했습니다. 계산과 기준 가격 자료를 확인한 뒤 다시 선택해 주세요." };
  }
  revalidateSaleResult(itemId);
  return { ok: true };
}

/** 같은 방식의 계산이 여러 개일 때 손익분기·분류가 쓸 기준을 사용자가 정한다. */
export async function setPrimaryScenarioAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  const id = intId(s(fd, "scenarioId"));
  if (itemId === null || id === null) return { message: "계산을 찾을 수 없습니다." };
  const saved = repo.setPrimaryScenario(getDb(), itemId, id, {
    isDemo: await isDemoMode(), scenarioRevision: s(fd, "scenarioRevision"), primaryRevision: s(fd, "choiceRevision"),
  });
  if (!saved) return { stale: true, message: "계산이나 기준 지정 상태가 바뀌었거나 현재 모드에서 찾을 수 없습니다. 최신 금액과 기준을 확인한 뒤 다시 선택해 주세요." };
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/triage");
  return { ok: true };
}

export type ScenarioRemovalState = { deletedId?: number; message?: string };

export async function deleteScenarioAction(previous: ScenarioRemovalState, fd: FormData): Promise<ScenarioRemovalState> {
  const itemId = intId(s(fd, "itemId"));
  const id = intId(s(fd, "scenarioId"));
  if (itemId === null || id === null || !repo.deleteScenario(getDb(), await isDemoMode(), itemId, id, s(fd, "removalRevision"))) {
    return { deletedId: previous.deletedId, message: "계산이나 기준 지정 상태가 바뀌었거나 현재 모드에서 찾을 수 없습니다. 최신 내용을 확인한 뒤 다시 지워 주세요." };
  }
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/triage");
  revalidatePath("/");
  return { deletedId: id };
}

// ---- 실제 판매 결과 ----

function revalidateSaleResult(itemId: number): void {
  for (const path of [`/items/${itemId}`, "/", "/results", "/triage", "/checkup"]) revalidatePath(path);
}

function saleResultMissing(fd: FormData): FormState {
  return { message: "물건을 찾을 수 없습니다. 휴지통이나 현재 사용 모드를 확인해 주세요.", values: values(fd) };
}

function saleResultChanged(fd: FormData): FormState {
  return {
    message: "다른 화면에서 판매 결과가 바뀌었습니다. 최신 결과를 확인해 주세요.",
    stale: true,
    values: values(fd),
  };
}

export async function saveSaleResultAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  if (itemId === null) return saleResultMissing(fd);
  const errors: Record<string, string> = {};
  const channel = s(fd, "channel").trim();
  if (channel === "") errors.channel = "어디에서 팔았는지 입력해 주세요.";
  else if (channel.length > 100) errors.channel = "100자 이내로 입력해 주세요.";
  const soldDate = s(fd, "soldDate").trim();
  if (!isValidYmd(soldDate)) errors.soldDate = "판매일을 YYYY-MM-DD 형식으로 입력해 주세요.";
  else if (soldDate > todayYmd()) errors.soldDate = "판매일은 오늘 이후일 수 없습니다.";
  let amount = 0;
  const a = parseAmount(s(fd, "amount"), "KRW");
  if (!a.ok) errors.amount = a.error;
  else if (a.minor <= 0) errors.amount = "금액은 0보다 커야 합니다.";
  else amount = a.minor;
  const typedTotal = optionalWon(s(fd, "costTotal"), "costTotal", errors);
  const costItems = {
    fee: optionalWon(s(fd, "feeActual"), "feeActual", errors),
    shipping: optionalWon(s(fd, "shippingActual"), "shippingActual", errors),
    packing: optionalWon(s(fd, "packingActual"), "packingActual", errors),
    transport: optionalWon(s(fd, "transportActual"), "transportActual", errors),
  };
  let costTotal = typedTotal;
  if (!errors.costTotal && !COST_KEYS.some((k) => errors[`${k}Actual`])) {
    const r = resolveActualCostTotal(typedTotal, costItems);
    if (!r.ok) errors.costTotal = r.error;
    else costTotal = r.total;
  }
  const minutesSpent = optionalMinutes(s(fd, "minutesSpent"), "minutesSpent", errors);
  const memo = s(fd, "memo").trim() || null;
  if (memo && memo.length > 1000) errors.memo = "메모는 1000자 이내로 입력해 주세요.";
  if (Object.keys(errors).length > 0) return { errors, values: values(fd), message: "입력 내용을 확인해 주세요." };

  const isDemo = await isDemoMode();
  const onlyOfferId = s(fd, "onlyOfferId");
  const source = onlyOfferId || s(fd, "appliedOfferId");
  const offerId = intId(source);
  if (source && offerId === null) return { message: "적용한 제안을 확인할 수 없습니다. 최신 제안을 확인해 주세요.", values: values(fd) };
  const saved = repo.upsertSaleResult(getDb(), isDemo, itemId, {
    channel,
    soldDate,
    amount,
    costTotal,
    feeActual: costItems.fee,
    shippingActual: costItems.shipping,
    packingActual: costItems.packing,
    transportActual: costItems.transport,
    minutesSpent,
    memo,
  }, s(fd, "expectedResult"), offerId === null ? undefined : { id: offerId, onlyAccepted: !!onlyOfferId });
  if (!saved.ok && saved.reason === "OFFER_CHANGED") {
    revalidatePath(`/items/${itemId}`);
    return { errors: { offer: "받기로 한 제안이 바뀌어 판매 결과를 저장하지 않았습니다. 판매처와 금액을 확인한 뒤 다시 저장해 주세요." }, values: values(fd) };
  }
  if (!saved.ok) return saved.reason === "ITEM_MISSING" ? saleResultMissing(fd) : saleResultChanged(fd);
  revalidateSaleResult(itemId);
  return { ok: true, message: "판매 결과를 저장했습니다.", values: { ...values(fd), expectedResult: saved.revision } };
}

export async function deleteSaleResultAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  if (itemId === null) return saleResultMissing(fd);
  const statusAfter = s(fd, "statusAfter") as ItemStatus;
  if (!ITEM_STATUSES.includes(statusAfter)) return { message: "삭제 후 물건 상태를 골라 주세요." };
  const isDemo = await isDemoMode();
  const removed = repo.deleteSaleResult(getDb(), isDemo, itemId, s(fd, "expectedResult"), statusAfter);
  if (!removed.ok) return removed.reason === "ITEM_MISSING" ? saleResultMissing(fd) : saleResultChanged(fd);
  revalidateSaleResult(itemId);
  const { listQuery } = inventoryListContext(s(fd, "list"));
  redirect(`${itemDetailHref(itemId, listQuery)}#result`);
}

// ---- 내 비용 묶음 ----

export async function saveCostPresetAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const isDemo = await isDemoMode();
  const conflict = formModeConflict(fd, isDemo);
  if (conflict) return conflict;
  const r = validateCostPreset(values(fd));
  if (!r.ok) return { errors: r.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const idRaw = s(fd, "presetId");
  if (idRaw !== "" && intId(idRaw) === null) return { values: values(fd), message: "고치려는 묶음을 찾을 수 없습니다." };
  const saved = repo.saveCostPreset(getDb(), isDemo, idRaw === "" ? null : intId(idRaw), r.value, s(fd, "editRevision"));
  if (!saved.ok) {
    if (saved.reason === "CHANGED") return { stale: true, values: values(fd), message: "다른 화면에서 묶음이 바뀌었습니다. 입력한 내용을 남겨 두었습니다. 최신 내용을 확인해 주세요." };
    return saved.reason === "DUPLICATE_NAME"
      ? { errors: { name: "같은 이름의 묶음이 이미 있습니다." }, values: values(fd), message: "입력 내용을 확인해 주세요." }
      : { values: values(fd), message: "고치려는 묶음을 찾을 수 없습니다. 화면을 새로 고쳐 주세요." };
  }
  revalidatePath("/presets");
  return idRaw === "" ? { ok: true, message: "묶음을 만들었습니다." } : { ok: true, message: "저장했습니다.", values: { ...values(fd), editRevision: saved.revision } };
}

export async function deleteCostPresetAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = intId(s(fd, "presetId"));
  if (id === null || !repo.deleteCostPreset(getDb(), await isDemoMode(), id, s(fd, "editRevision"))) {
    return { stale: true, message: "다른 화면에서 묶음이 바뀌었거나 삭제되었습니다. 최신 내용을 확인한 뒤 다시 지워 주세요." };
  }
  revalidatePath("/presets");
  return { ok: true };
}

// ---- 판매글 템플릿 ----

export async function saveTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const isDemo = await isDemoMode();
  const conflict = formModeConflict(fd, isDemo);
  if (conflict) return conflict;
  const r = validateTemplateInput({ name: s(fd, "name"), body: s(fd, "body") });
  if (!r.ok) return { errors: r.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const idRaw = s(fd, "templateId");
  if (idRaw !== "" && intId(idRaw) === null) return { values: values(fd), message: "고치려는 템플릿을 찾을 수 없습니다." };
  const saved = repo.saveTemplate(getDb(), isDemo, idRaw === "" ? null : intId(idRaw), r.value, s(fd, "editRevision"));
  if (!saved.ok) {
    if (saved.reason === "CHANGED") return { stale: true, values: values(fd), message: "다른 화면에서 템플릿이 바뀌었습니다. 입력한 내용을 남겨 두었습니다. 최신 내용을 확인해 주세요." };
    return saved.reason === "DUPLICATE_NAME"
      ? { errors: { name: "같은 이름의 템플릿이 이미 있습니다." }, values: values(fd), message: "입력 내용을 확인해 주세요." }
      : { values: values(fd), message: "고치려는 템플릿을 찾을 수 없습니다. 화면을 새로 고쳐 주세요." };
  }
  revalidatePath("/templates");
  return idRaw === "" ? { ok: true, message: "템플릿을 만들었습니다." } : { ok: true, message: "저장했습니다.", values: { ...values(fd), editRevision: saved.revision } };
}

export async function deleteTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = intId(s(fd, "templateId"));
  if (id === null || !repo.deleteTemplate(getDb(), await isDemoMode(), id, s(fd, "editRevision"))) {
    return { stale: true, message: "다른 화면에서 템플릿이 바뀌었거나 삭제되었습니다. 최신 내용을 확인한 뒤 다시 지워 주세요." };
  }
  revalidatePath("/templates");
  return { ok: true };
}

// ---- 내 판매글에 올린 가격 ----

async function saveDatedEntry(fd: FormData, insert: (tx: Db, itemId: number) => void): Promise<FormState | null> {
  const db = getDb();
  const isDemo = await isDemoMode();
  const itemId = intId(s(fd, "itemId"));
  const savedId = db.transaction((tx) => {
    const item = itemId === null ? undefined : repo.getItem(tx, isDemo, itemId);
    if (!item) return null;
    insert(tx, item.id);
    return item.id;
  }, { behavior: "immediate" });
  if (savedId === null) return { values: values(fd), message: "물건을 찾을 수 없어 저장하지 않았습니다. 입력값은 남아 있습니다. 사용 모드를 확인하거나 다른 탭의 휴지통에서 물건을 되살린 뒤 다시 저장해 주세요. 완전히 삭제했다면 입력 내용을 복사해 새 물건에 기록해 주세요." };
  revalidatePath(`/items/${savedId}`);
  return null;
}

function postedPriceInput(fd: FormData) {
  return validatePostedPriceInput(
    { postedDate: s(fd, "postedDate"), amount: s(fd, "amount"), channel: s(fd, "channel"), memo: s(fd, "memo") },
    todayYmd(),
  );
}

export async function savePostedPriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = postedPriceInput(fd);
  if (!r.ok) return { errors: r.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const failure = await saveDatedEntry(fd, (tx, itemId) => { repo.insertPostedPrice(tx, itemId, r.value); });
  if (failure) return failure;
  revalidatePath("/results");
  return { ok: true, message: "기록했습니다." };
}

async function changePostedPrice(fd: FormData, value: ValidPostedPriceInput | null): Promise<FormState | null> {
  const itemId = intId(s(fd, "itemId"));
  const id = intId(s(fd, "postedPriceId"));
  const result = itemId !== null && id !== null
    ? repo.changePostedPrice(getDb(), await isDemoMode(), itemId, id, s(fd, "editRevision"), value)
    : "NOT_FOUND";
  if (result === "NOT_FOUND") return { stale: true, values: values(fd), message: "이 물건의 게시 가격 기록을 찾을 수 없습니다. 사용 모드와 삭제 여부를 확인해 주세요." };
  if (result === "CHANGED") return { stale: true, values: values(fd), message: "다른 화면에서 이 게시 가격 기록을 수정했습니다. 최신 내용을 확인해 주세요." };
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/results");
  return null;
}

export async function updatePostedPriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = postedPriceInput(fd);
  if (!r.ok) return { errors: r.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const failure = await changePostedPrice(fd, r.value);
  if (failure) return failure;
  const { listQuery } = inventoryListContext(s(fd, "list"));
  const view = readPriceView({ days: s(fd, "days"), sort: s(fd, "sort"), hide: s(fd, "hide") });
  redirect(`${withPriceView(itemDetailHref(Number(s(fd, "itemId")), listQuery), view)}#posted-${Number(s(fd, "postedPriceId"))}`);
}

export async function deletePostedPriceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return (await changePostedPrice(fd, null)) ?? { ok: true };
}

// ---- 받은 제안 ----

export async function saveOfferAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = validateOfferInput(
    { receivedDate: s(fd, "receivedDate"), amount: s(fd, "amount"), channel: s(fd, "channel"), memo: s(fd, "memo") },
    todayYmd(),
  );
  if (!r.ok) return { errors: r.errors, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const failure = await saveDatedEntry(fd, (tx, itemId) => { repo.insertOffer(tx, itemId, r.value); });
  if (failure) return failure;
  return { ok: true, message: "제안을 기록했습니다." };
}

export async function setOfferStatusAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  const id = intId(s(fd, "offerId"));
  const status = OFFER_STATUSES.find((value) => value === s(fd, "status"));
  const expectedStatus = OFFER_STATUSES.find((value) => value === s(fd, "expectedStatus"));
  if (itemId === null || id === null || !status || !expectedStatus) {
    return { stale: true, message: "제안 정보를 확인할 수 없어 변경하지 않았습니다. 최신 제안을 불러와 주세요." };
  }
  const changed = repo.setOfferStatus(getDb(), await isDemoMode(), { itemId, id, status, expectedStatus });
  if (!changed) return { stale: true, message: "제안 상태가 바뀌었거나 기록을 찾을 수 없어 변경하지 않았습니다. 최신 제안을 확인해 주세요." };
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/");
  return { ok: true };
}

export async function deleteOfferAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const itemId = intId(s(fd, "itemId"));
  const id = intId(s(fd, "offerId"));
  const expectedStatus = OFFER_STATUSES.find((value) => value === s(fd, "expectedStatus"));
  if (itemId === null || id === null || !expectedStatus) {
    return { stale: true, message: "제안 정보를 확인할 수 없어 삭제하지 않았습니다. 최신 제안을 불러와 주세요." };
  }
  const changed = repo.deleteOffer(getDb(), await isDemoMode(), { itemId, id, expectedStatus });
  if (!changed) return { stale: true, message: "제안 상태가 바뀌었거나 기록을 찾을 수 없어 삭제하지 않았습니다. 최신 제안을 확인해 주세요." };
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/");
  return { ok: true };
}

// ---- 사진 ----

export type PhotoUploadResult = {
  saved: number;
  /** 이 물건에 이미 있는 사진과 같아 건너뛴 수 */
  duplicates: number;
  failures: { name: string; message: string }[];
  /** 남은 자리를 다 채운 뒤 저장하지 않은 수 */
  overLimit: number;
  /** 물건을 찾지 못해 처리를 멈춘 사진 뒤에 남은 수 */
  afterStop: number;
  /** 이 요청의 저장 시점에 사진 장수 한도에 닿았다. */
  full?: true;
  /** 물건이 사라져 업로드를 멈춘 이유. */
  stopped?: string;
};

const PHOTO_ITEM_MISSING =
  "물건을 찾을 수 없어 사진을 저장하지 않았습니다. 사용 모드를 확인하거나 다른 탭의 휴지통에서 물건을 되살린 뒤 다시 올려 주세요.";

/** 결과 안내에 보여 줄 파일 이름(사용자가 고른 이름 그대로, 저장하지 않는다). */
function photoFileName(file: File): string {
  const name = file.name.trim() || "이름 없는 파일";
  return name.length > 80 ? `${name.slice(0, 79)}…` : name;
}

function revalidatePhotoPages(itemId: number) {
  revalidatePath(`/items/${itemId}`);
  revalidatePath(`/items/${itemId}/summary`);
  revalidatePath("/");
}

/**
 * 사진을 물건에 붙인다. 화면은 요청 크기 한도 안에서 한 장씩 차례로 보내고, 스크립트 없이 보낸 폼은 여러 장을 한 번에 보낸다.
 * 사진마다 서버에서 다시 인코딩해 위치 정보 같은 메타데이터를 지운 JPEG만 저장한다. 원래 파일 이름은 저장하지 않는다.
 */
export async function uploadPhotosAction(fd: FormData): Promise<PhotoUploadResult> {
  const result: PhotoUploadResult = { saved: 0, duplicates: 0, failures: [], overLimit: 0, afterStop: 0 };
  const db = getDb();
  const isDemo = await isDemoMode();
  const itemId = intId(s(fd, "itemId"));
  if (itemId === null || !repo.getItem(db, isDemo, itemId)) return { ...result, stopped: PHOTO_ITEM_MISSING };
  // 파일을 고르지 않고 보낸 폼에는 이름도 내용도 없는 항목이 하나 들어 있다.
  const files = fd.getAll("photo").filter((v): v is File => typeof v !== "string" && !(v.size === 0 && v.name === ""));
  if (!files.length) return { ...result, stopped: "올릴 사진을 골라 주세요." };
  for (const [i, file] of files.entries()) {
    if (file.size > PHOTO_MAX_BYTES) {
      result.failures.push({ name: photoFileName(file), message: PHOTO_ERROR_MESSAGE.TOO_LARGE });
      continue;
    }
    const processed = await processPhoto(new Uint8Array(await file.arrayBuffer()));
    if (!processed.ok) {
      result.failures.push({ name: photoFileName(file), message: PHOTO_ERROR_MESSAGE[processed.error] });
      continue;
    }
    const saved = insertPhoto(db, isDemo, itemId, processed.photo);
    if (saved.ok) {
      result.saved += 1;
      if (saved.full) result.full = true;
    } else if (saved.reason === "DUPLICATE") {
      result.duplicates += 1;
    } else if (saved.reason === "LIMIT") {
      result.full = true;
    } else {
      result.stopped = PHOTO_ITEM_MISSING;
    }
    if (result.full) {
      // 마지막 자리를 채운 경우 다음 파일부터, 이미 차 있던 경우 지금 파일부터 센다.
      result.overLimit = files.length - i - (saved.ok ? 1 : 0);
      break;
    }
    if (result.stopped) {
      result.afterStop = files.length - i - 1;
      break;
    }
  }
  // 저장 직후 응답만 끊겼다면 재시도가 중복이어도 화면의 사진 목록은 아직 이전 상태다.
  if (result.saved > 0 || result.duplicates > 0 || result.full) revalidatePhotoPages(itemId);
  return result;
}

/** 기본 폼도 파일별 결과를 표시한다. 앞선 제출 결과는 이번 집계에 넣지 않는다. */
export async function uploadPhotosFormAction(_previous: PhotoUploadResult | null, fd: FormData): Promise<PhotoUploadResult> {
  return uploadPhotosAction(fd);
}

/** 사진 한 장을 지운다. 다른 탭에서 이미 지웠어도 화면은 최신 목록으로 다시 그린다. */
export async function deletePhotoAction(fd: FormData): Promise<void> {
  const itemId = intId(s(fd, "itemId"));
  const photoId = intId(s(fd, "photoId"));
  if (itemId === null || photoId === null) return;
  deletePhoto(getDb(), await isDemoMode(), itemId, photoId);
  revalidatePhotoPages(itemId);
}

export async function movePhotoToPositionAction(_previous: string, fd: FormData): Promise<string> {
  const itemId = intId(s(fd, "itemId"));
  const photoId = intId(s(fd, "photoId"));
  const position = s(fd, "move") === "cover" ? 1 : intId(s(fd, "position"));
  if (itemId === null || photoId === null || position === null) return "사진과 순서를 다시 선택해 주세요.";
  const moved = movePhotoToPosition(getDb(), await isDemoMode(), itemId, photoId, position, s(fd, "order"));
  revalidatePhotoPages(itemId);
  return moved ? `사진 순서를 ${position}번째로 적용했습니다.` : "사진 목록이 바뀌었습니다. 최신 순서를 확인하고 다시 선택해 주세요.";
}

// ---- 배분: 시간당 가치 ----

export async function saveTimeValueAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const isDemo = await isDemoMode();
  const conflict = formModeConflict(fd, isDemo);
  if (conflict) return conflict;
  const r = validateTimeValue(s(fd, "timeValuePerHour"));
  if (!r.ok) return { errors: { timeValuePerHour: r.error }, values: values(fd), message: "입력 내용을 확인해 주세요." };
  const rawExpected = fd.get("expectedTimeValue");
  const expected = typeof rawExpected === "string" ? validateTimeValue(rawExpected) : null;
  if (!expected?.ok) return { values: values(fd), message: "작성할 때의 시간당 가치를 확인할 수 없습니다. 입력값을 복사한 뒤 화면을 다시 열어 주세요." };
  const result = repo.setTimeValuePerHour(getDb(), isDemo, r.value, expected.value);
  const nextValues = { ...values(fd), expectedTimeValue: String(result.current ?? "") };
  revalidatePath("/triage");
  if (!result.saved) {
    const latest = result.current === null ? "미설정(모름)" : `${result.current.toLocaleString("ko-KR")}원`;
    return { stale: true, values: nextValues, message: `다른 탭에서 시간당 가치를 바꿨습니다. 현재 저장된 값은 ${latest}입니다. 입력값은 남겨 두었습니다.` };
  }
  return {
    ok: true,
    message: r.value === null ? "비워 두었습니다(모름). 시간 대비 판단은 보류됩니다." : "저장했습니다.",
    values: nextValues,
  };
}

// ---- 가져오기 API 설정 ----

export type ImportTokenState = { token?: string; generation?: number; message?: string };

/** 토큰 설정을 바꾼다. 발급에 성공한 응답에서만 원문을 한 번 보여 준다. */
export async function changeImportTokenAction(_prev: ImportTokenState, fd: FormData): Promise<ImportTokenState> {
  const operation = s(fd, "operation");
  const expected = intId(s(fd, "tokenGeneration"));
  if (expected === null || (operation !== "issue" && operation !== "revoke")) {
    return { message: "토큰 설정을 확인할 수 없습니다. 화면을 새로 고친 뒤 다시 시도해 주세요." };
  }
  const issued = operation === "issue" ? generateImportToken() : null;
  const generation = repo.setImportTokenHash(getDb(), issued?.hash ?? null, expected);
  revalidatePath("/settings");
  if (generation === null) return { message: "다른 화면에서 토큰 설정이 바뀌었습니다. 현재 상태를 확인한 뒤 다시 시도해 주세요." };
  return issued
    ? { token: issued.token, generation, message: "새 토큰을 만들었습니다. 지금만 볼 수 있으니 바로 복사해 두세요." }
    : { generation, message: "토큰을 폐기했습니다." };
}

/** 가져오기 API 사용 기록을 비운다. */
export async function clearImportEventsAction(_prev: string, fd: FormData): Promise<string> {
  const cleared = clearImportEvents(getDb(), s(fd, "reviewedRevision"));
  revalidatePath("/settings");
  return cleared ? "사용 기록을 비웠습니다." : "사용 기록이 바뀌어 비우지 않았습니다. 최신 기록을 확인해 주세요.";
}

// ---- 백업 사본 ----

/** 지금 DB의 사본을 backups 폴더에 만든다. 사용자가 누를 때만 실행한다. */
export async function createSnapshotAction(_prev: FormState, _fd: FormData): Promise<FormState> {
  void _prev;
  void _fd;
  const r = createSnapshot(getSqlite(), resolveDbPath());
  revalidatePath("/settings");
  if (!r.ok) return { message: r.error };
  return { ok: true, message: `사본을 만들었습니다: ${r.snapshot.name} (실제 물건 ${r.items}개, 실제 가격 자료 ${r.prices}건)` };
}

export type DbHealthState = { report?: HealthReport; checkedAt?: string };

export async function checkSnapshotAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const file = snapshotPath(resolveDbPath(), s(fd, "name"));
  if (!file) return { message: "사본을 찾을 수 없습니다. 사본 목록을 새로 고쳐 주세요." };
  const check = validateBackup(file);
  if (!check.ok) return { message: check.error };
  return {
    ok: true,
    message: `복구 전 검사를 통과했습니다. 실제 물건 ${check.items}개, 가격 자료 ${check.prices}건 (휴지통 포함).`,
  };
}

/** DB 점검: 읽기만 하고 고치지 않는다. 결과는 화면에만 보여 주고 저장하지 않는다. */
export async function checkDbHealthAction(_prev: DbHealthState, _fd: FormData): Promise<DbHealthState> {
  void _prev;
  void _fd;
  const checkedAt = new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
  return { report: checkDbHealth(getSqlite()), checkedAt };
}

export async function deleteSnapshotAction(fd: FormData): Promise<void> {
  deleteSnapshot(resolveDbPath(), s(fd, "name"));
  revalidatePath("/settings");
}

export async function saveExtensionIdAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const submitted = fd.get("extensionId");
  const expected = fd.get("expectedExtensionId");
  if (typeof submitted !== "string" || typeof expected !== "string" || (expected !== "" && !isValidExtensionId(expected))) {
    return { values: values(fd), message: "작성할 때의 확장 ID를 확인할 수 없습니다. 입력값을 복사한 뒤 화면을 다시 열어 주세요." };
  }
  const raw = submitted.trim();
  if (raw !== "" && !isValidExtensionId(raw)) {
    return {
      errors: { extensionId: "확장 ID는 영문 소문자 a~p 32자입니다. chrome://extensions 또는 확장 팝업에서 복사해 주세요." },
      values: values(fd),
      message: "입력 내용을 확인해 주세요.",
    };
  }
  const result = repo.setImportExtensionId(getDb(), raw || null, expected || null);
  const nextValues = { extensionId: submitted, expectedExtensionId: result.current ?? "" };
  revalidatePath("/settings");
  if (!result.saved) {
    const latest = result.current === null ? "현재 허용한 확장이 없습니다." : `현재 허용한 확장 ID는 ${result.current}입니다.`;
    return { stale: true, values: nextValues, message: `다른 탭에서 확장 ID를 바꿔 저장하지 않았습니다. ${latest} 입력값은 남겨 두었습니다.` };
  }
  return {
    ok: true,
    message: raw === "" ? "확장 ID를 지웠습니다. 확장에서 보내는 요청은 거부됩니다." : "저장했습니다.",
    values: { ...nextValues, extensionId: raw },
  };
}

// ---- 모드 전환 ----

export async function enterDemoAction(): Promise<void> {
  const db = getDb();
  if (repo.countDemoItems(db) === 0) seedDemo(db, todayYmd());
  (await cookies()).set(MODE_COOKIE, "demo", { httpOnly: true, sameSite: "lax", path: "/" });
  revalidatePath("/", "layout");
  redirect("/");
}

export async function resetDemoAction(): Promise<void> {
  seedDemo(getDb(), todayYmd());
  revalidatePath("/", "layout");
  redirect("/");
}

export async function exitDemoAction(): Promise<void> {
  (await cookies()).delete(MODE_COOKIE);
  revalidatePath("/", "layout");
  redirect("/");
}
