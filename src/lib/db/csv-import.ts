import { createHash } from "node:crypto";
import { MAX_CSV_BYTES, MAX_CSV_ROWS, planCsvImport, type CsvPlan, type CsvRowError } from "@/lib/domain/csv";
import { planItemsCsvImport } from "@/lib/domain/items-csv";
import { formatMoney } from "@/lib/domain/money";
import { CATEGORY_LABEL, CONDITION_LABEL, ITEM_STATUS_LABEL, PRICE_TYPE_INFO } from "@/lib/domain/types";
import type { Db } from "./client";
import { createItems, getItem, importPrices, listAllItems, listPricesForDedup, priceTargetFields, priceTargetRevision } from "./repo";

type CsvPreviewRow = { line: number; label: string; detail: string; previous?: { count: number; trashed: number } };
type PreviousPrice = { id: number; trashed: boolean };
type ReviewPlan<Value> = Omit<CsvPlan<Value>, "valid"> & {
  valid: { line: number; value: Value; previous?: PreviousPrice[] }[];
};

export type CsvImportState = {
  message?: string;
  imported?: number;
  headerError?: string;
  rowErrors?: CsvRowError[];
  preview?: {
    fingerprint: string;
    count: number;
    rows: CsvPreviewRow[];
    selectedLines: number[];
    priceTarget?: ReturnType<typeof priceTargetFields> & { id: number; revision: string };
  };
};

type CsvUpload = {
  text: string;
  fileHash: string;
  intent: "direct" | "preview" | "confirm";
  fingerprint: string | null;
  selectedLines?: Set<number>;
};

type CsvTarget = { kind: "items"; isDemo: boolean } | { kind: "prices"; isDemo: boolean; itemId: number; targetRevision: string };

const FILE_CHANGED = "파일이나 등록된 자료가 바뀌었습니다. 새로 검사한 내용을 확인해 주세요.";
const CHECK_SELECTION = "가져올 행을 다시 선택해 주세요. 저장한 행은 없습니다.";
const SAVE_FAILED = "CSV를 저장하지 못했습니다. 새로 등록된 행은 없습니다. 선택한 파일로 다시 시도해 주세요.";

export async function readCsvUpload(fd: FormData): Promise<CsvUpload | { headerError: string }> {
  const intent = fd.get("intent") ?? "direct";
  if (fd.getAll("intent").length > 1 || (intent !== "direct" && intent !== "preview" && intent !== "confirm")) {
    return { headerError: "CSV 파일을 다시 확인해 주세요." };
  }
  if (intent === "direct" && (fd.has("fingerprint") || fd.has("selectedLine"))) return { headerError: CHECK_SELECTION };
  const selectedLines = intent === "confirm" ? new Set<number>() : undefined;
  if (selectedLines) {
    for (const value of fd.getAll("selectedLine")) {
      if (typeof value !== "string" || !/^[1-9]\d{0,6}$/.test(value) || selectedLines.has(Number(value)) || selectedLines.size >= MAX_CSV_ROWS) {
        return { headerError: CHECK_SELECTION };
      }
      selectedLines.add(Number(value));
    }
  }
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { headerError: "CSV 파일을 선택해 주세요." };
  if (file.size > MAX_CSV_BYTES) return { headerError: "파일이 너무 큽니다(최대 1MB)." };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { headerError: "CSV 파일을 읽지 못했습니다. 파일을 다시 선택해 주세요." };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { headerError: "CSV 파일을 UTF-8로 읽을 수 없습니다. 원본에서 한글이 제대로 보이는지 확인한 뒤 CSV UTF-8 형식으로 다시 저장해 주세요." };
  }
  const fingerprint = fd.get("fingerprint");
  return {
    text,
    fileHash: createHash("sha256").update(bytes).digest("hex"),
    intent,
    fingerprint: typeof fingerprint === "string" ? fingerprint : null,
    selectedLines,
  };
}

function finishImport<Value>(
  upload: CsvUpload,
  scope: CsvTarget,
  plan: ReviewPlan<Value>,
  summarize: (value: Value) => Pick<CsvPreviewRow, "label" | "detail">,
  save: (values: Value[]) => number,
): CsvImportState {
  if (plan.headerError) return { headerError: plan.headerError };
  const rowErrors = plan.errors;
  // 같은 파일의 재검사에서만 체크한 줄을 유지한다. 실제 저장은 전체 계획까지 일치해야 한다.
  const filePrefix = upload.fileHash + ".";
  const directReview = upload.intent === "direct" && plan.valid.some(row => row.previous);
  const fingerprint = upload.intent === "direct" && !directReview ? null
    : filePrefix + createHash("sha256").update(JSON.stringify({ file: upload.fileHash, scope, plan })).digest("hex");
  const requested = upload.selectedLines;
  const selected = !requested ? plan.valid : upload.fingerprint?.startsWith(filePrefix)
    ? plan.valid.filter(row => requested.has(row.line)) : [];
  const review = (keepSelection = false): CsvImportState => ({
    rowErrors,
    preview: {
      fingerprint: fingerprint!,
      count: plan.valid.length,
      rows: plan.valid.map(({ line, value, previous }) => ({
        line, ...summarize(value),
        ...(previous && { previous: { count: previous.length, trashed: previous.filter(p => p.trashed).length } }),
      })),
      selectedLines: selected.filter(row => keepSelection || !row.previous).map(row => row.line),
    },
  });
  if (upload.intent === "preview") return review();
  if (directReview) return { ...review(), message: "이미 가져온 행이 있어 저장하지 않았습니다. 추가할 행을 확인해 주세요." };
  if (upload.intent === "confirm" && fingerprint !== upload.fingerprint) return { ...review(), message: FILE_CHANGED };
  if (upload.intent === "confirm" && (!selected.length || selected.length !== requested?.size)) {
    return { ...review(), headerError: CHECK_SELECTION };
  }

  let imported: number;
  try {
    // 각 저장 함수는 같은 연결의 저장점으로 보호된다. 한 행이라도 쓰지 못하면 전체를 되돌린다.
    imported = selected.length > 0 ? save(selected.map(({ value }) => value)) : 0;
  } catch {
    return { ...(upload.intent === "confirm" ? review(true) : {}), headerError: SAVE_FAILED };
  }
  const message = scope.kind === "items"
    ? rowErrors.length === 0
      ? `물건 ${imported}개를 등록했습니다.`
      : `물건 ${imported}개를 등록했고, ${rowErrors.length}행은 건너뛰었습니다.`
    : rowErrors.length === 0
      ? `${imported}건을 가져왔습니다.`
      : `${imported}건을 가져왔고, ${rowErrors.length}건은 오류로 건너뛰었습니다.`;
  const omitted = plan.valid.length - selected.length;
  return { imported, rowErrors, message: omitted ? message + ` 선택하지 않은 ${omitted}행은 등록하지 않았습니다.` : message };
}

/** 검토는 읽기만 한다. 가져오기는 대상·중복 검사를 쓰기와 한 트랜잭션에 둔다. */
export function processCsvImport(db: Db, target: CsvTarget, upload: CsvUpload, today: string): CsvImportState {
  if (target.kind === "items" && target.isDemo) {
    return { headerError: "데모 모드에서는 물건을 가져올 수 없습니다. 실제 사용으로 돌아간 뒤 다시 해 주세요." };
  }
  try {
    return db.transaction((tx) => {
      if (target.kind === "items") {
        const plan = planItemsCsvImport(upload.text, listAllItems(tx, false), today);
        return finishImport(upload, target, plan, (value) => ({
          label: value.name,
          detail: [CATEGORY_LABEL[value.category], CONDITION_LABEL[value.condition], ITEM_STATUS_LABEL[value.status], value.identifier]
            .filter(Boolean).join(" · "),
        }), (values) => createItems(tx, false, values));
      }

      const item = getItem(tx, target.isDemo, target.itemId);
      if (!item) return { headerError: "가격 자료를 넣을 물건을 찾을 수 없습니다. 휴지통이나 현재 사용 모드를 확인해 주세요." };
      // 가격 자료는 휴지통에 있는 행도 중복 검사에 포함한다.
      const existing = listPricesForDedup(tx, item.id);
      const plan = planCsvImport(upload.text, today, existing, item);
      // 같은 금액도 별개 관측일 수 있다. 매물 식별자가 없을 때만 같은 파일의 원본 줄을 대조한다.
      const byRow = new Map<string, PreviousPrice[]>();
      for (const price of existing) {
        if (!price.csvRowKey) continue;
        const matches = byRow.get(price.csvRowKey) ?? [];
        matches.push({ id: price.id, trashed: price.deletedAt !== null });
        byRow.set(price.csvRowKey, matches);
      }
      const valid = plan.valid.map(({ line, value }) => {
        const csvRowKey = value.externalId || value.normalizedUrl ? null
          : createHash("sha256").update(upload.fileHash + ":" + line).digest("hex");
        // 기존 가격 ID까지 확인값에 넣어 사용자가 다시 체크한 추가 등록도 한 번만 처리한다.
        const previous = csvRowKey ? byRow.get(csvRowKey)?.sort((a, b) => a.id - b.id) : undefined;
        return { line, value: { ...value, csvRowKey }, previous };
      });
      const revision = priceTargetRevision(item);
      const changed = revision !== target.targetRevision;
      // 파일 선택 후 물건이 바뀌면 바로 가져오기도 현재 물건을 기준으로 다시 검토한다.
      const result = finishImport(changed ? { ...upload, intent: "preview" } : upload, { ...target, targetRevision: revision }, { ...plan, valid }, (value) => ({
        label: value.sourceName,
        detail: [
          PRICE_TYPE_INFO[value.priceType].label,
          formatMoney(value.amountMinor, value.currency),
          `${value.checkedDate} 확인`,
          value.externalId,
          value.productIdentifier,
          value.condition && CONDITION_LABEL[value.condition],
          value.components && `구성품 ${value.components}`,
          value.componentsMatch === "YES" ? "구성 같음" : value.componentsMatch === "NO" ? "구성 다름" : null,
          value.includedInComparison ? null : "비교에서 제외",
        ].filter(Boolean).join(" · "),
      }), (values) => importPrices(tx, item, values));
      if (result.preview) {
        result.preview.priceTarget = { id: item.id, revision, ...priceTargetFields(item) };
        if (changed) result.message = "비교할 물건 정보가 바뀌어 저장하지 않았습니다. 현재 물건과 각 행의 모델·상태·구성품을 다시 대조해 주세요.";
      }
      return result;
    }, { behavior: upload.intent === "preview" ? "deferred" : "immediate" });
  } catch {
    return { headerError: upload.intent === "preview" ? "CSV를 검사하지 못했습니다. 다시 시도해 주세요." : SAVE_FAILED };
  }
}
