// 팝업. 모든 동작은 사용자의 클릭에서만 시작한다(백그라운드 스크립트·콘텐츠 스크립트 없음).
import { APP_ORIGIN, AppError, ChangedImportTarget, MissingImportTarget, SaveOutcomeUnknown, editUrl, importOne, searchItems } from "./api";
import { suggestFromUrl } from "../../src/lib/domain/url-suggest";
import { parseAmount } from "../../src/lib/domain/money";
import { CONDITION_LABEL, ITEM_STATUS_LABEL } from "../../src/lib/domain/types";
import type { ExtractResult } from "./parsers";
import { buildDraft, parseLastItem, samePreviewSource, toRecord, type LastItem, type PreviewDraft } from "./suggest";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const TOKEN_KEY = "importToken";
const LAST_ITEM_KEY = "lastItem";
let itemRevision = 0;
const missingItems = new Set<number>();
let previewSource = "";
const edited = new Set<string>();
const draftBaseline = new Map<string, string>();
const draftEdits = new Set<string>();

function rememberDraft(): void {
  draftEdits.clear();
  for (const id of ["priceType", "amount", "productIdentifier", "condition", "bundleType", "componentsMatch", "checkedDate", "sourceName", "sourceUrl", "externalId", "memo"]) {
    draftBaseline.set(id, $<HTMLInputElement | HTMLSelectElement>(id).value);
  }
}

function resetComparison(): void {
  $<HTMLSelectElement>("componentsMatch").value = "";
  $<HTMLInputElement>("confirm").checked = false;
}

function clearItemChoices(): number {
  $("items").replaceChildren();
  resetComparison();
  return ++itemRevision;
}

function todayYmd(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
}

function say(text: string, kind: "ok" | "error" | "" = "", link?: { href: string; label: string }): void {
  const el = $("message");
  el.textContent = text;
  el.className = kind;
  if (link) {
    // 로컬 앱 화면으로 가는 링크만 붙인다(새 탭).
    const a = document.createElement("a");
    a.href = link.href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = link.label;
    el.append(" ", a);
  }
}

async function getToken(): Promise<string> {
  const v = (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
  return typeof v === "string" ? v : "";
}

async function refreshTokenStatus(): Promise<void> {
  $("tokenStatus").textContent = (await getToken()) ? "저장됨" : "없음";
}

/** 현재 탭의 문서를 한 번 읽는다. 사용자가 "이 페이지 읽기"를 눌렀을 때만 호출된다. */
async function readActiveTab(): Promise<ExtractResult> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { supported: false, url: "" };
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["extract.js"],
    });
    const r = res?.result as ExtractResult | undefined;
    if (r && typeof r === "object" && "supported" in r) return r;
  } catch {
    // 브라우저 내부 페이지 등 읽을 수 없는 탭. 값을 채우지 않고 직접 입력으로 넘긴다.
  }
  return { supported: false, url: tab.url ?? "" };
}

function fill(d: PreviewDraft): void {
  previewSource = d.sourceUrl;
  edited.clear();
  ($("priceType") as HTMLSelectElement).value = d.priceType;
  $("typeNote").textContent = d.priceType
    ? "페이지에 표시된 판매 상태에서 제안한 값입니다. 맞는지 확인해 주세요."
    : "판매 상태를 읽지 못했습니다. 페이지를 보고 직접 골라 주세요.";
  ($("amount") as HTMLInputElement).value = d.amount;
  $<HTMLInputElement>("productIdentifier").value = "";
  ($("condition") as HTMLSelectElement).value = d.condition;
  $<HTMLSelectElement>("bundleType").value = "SINGLE";
  ($("checkedDate") as HTMLInputElement).value = d.checkedDate;
  ($("checkedDate") as HTMLInputElement).max = d.checkedDate;
  ($("sourceName") as HTMLInputElement).value = d.sourceName;
  ($("sourceUrl") as HTMLInputElement).value = d.sourceUrl;
  ($("externalId") as HTMLInputElement).value = d.externalId;
  ($("memo") as HTMLInputElement).value = d.memo;
  const list = $("problems");
  list.replaceChildren(
    ...d.problems.map((p) => {
      const li = document.createElement("li");
      li.textContent = p;
      return li;
    }),
  );
  list.hidden = d.problems.length === 0;
  $("preview").hidden = false;
  rememberDraft();
}

function updatePreviewSource(): void {
  const url = $<HTMLInputElement>("sourceUrl").value.trim();
  // URL만 빼고 저장할 수 있다. 나중에 다른 주소를 넣을 때는 마지막 매물과 비교한다.
  if (!url) return;
  const previous = previewSource;
  previewSource = url;
  if (samePreviewSource(previous, url)) return;

  if (previous) $<HTMLSelectElement>("bundleType").value = "SINGLE";
  const suggestion = suggestFromUrl(url);
  for (const id of ["sourceName", "externalId", "priceType", "amount", "memo"] as const) {
    if (edited.has(id)) continue;
    const field = $<HTMLInputElement | HTMLSelectElement>(id);
    field.value = id === "sourceName" || id === "externalId" ? suggestion?.[id] ?? "" : "";
  }
  $("problems").replaceChildren();
  $("problems").hidden = true;
  $("typeNote").textContent = "새 주소의 매물을 보고 가격 유형을 확인해 주세요.";
  $<HTMLInputElement>("confirm").checked = false;
  say("원문 URL이 바뀌었습니다. 새 매물의 가격·유형과 직접 입력한 값을 다시 확인해 주세요.");
}

function itemRadio(id: number, name: string, detail: string, targetRevision?: string): HTMLLabelElement {
  const label = document.createElement("label");
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "item";
  radio.value = String(id);
  radio.dataset.label = name;
  if (targetRevision) radio.dataset.targetRevision = targetRevision;
  label.append(radio, document.createTextNode(`#${id} · ${name}${detail}`));
  return label;
}

/** 지난번에 저장한 물건을 선택지 하나로 보여 준다(고르지는 않는다). 검색하면 검색 결과로 바뀐다. */
async function showLastItem(revision: number): Promise<void> {
  const last = parseLastItem((await chrome.storage.local.get(LAST_ITEM_KEY))[LAST_ITEM_KEY]);
  if (!last || revision !== itemRevision || missingItems.has(last.id)) return;
  $("items").replaceChildren(itemRadio(last.id, last.label, " — 지난번에 고른 물건", last.targetRevision));
}

async function findItems(): Promise<void> {
  const revision = clearItemChoices();
  const query = $<HTMLInputElement>("itemQuery").value;
  const token = await getToken();
  if (revision !== itemRevision) return;
  if (!token) return say("먼저 가져오기 토큰을 저장해 주세요.", "error");
  try {
    const items = await searchItems(token, query);
    if (revision !== itemRevision) return;
    for (const item of items) missingItems.delete(item.id);
    const box = $("items");
    box.replaceChildren(
      ...items.map((it) => {
        const name = it.identifier ? `${it.name} (${it.identifier})` : it.name;
        const status = it.status ? ` · ${ITEM_STATUS_LABEL[it.status]}` : "";
        const condition = it.condition ? ` · ${CONDITION_LABEL[it.condition]}` : "";
        return itemRadio(it.id, name, status + condition, it.targetRevision);
      }),
    );
    if (items.length === 0) {
      say(/^#\d+$/.test(query.trim())
        ? "이 번호의 실제 물건을 찾지 못했습니다. 앱에서 번호와 휴지통을 확인해 주세요."
        : "조건에 맞는 물건이 없습니다. 검색어를 바꾸거나 앱에서 물건을 확인해 주세요.");
    } else {
      say(items.length === 50 ? "최근 물건 50건을 표시했습니다. 이름·모델명으로 좁히거나 #물건번호로 찾아 주세요." : "");
    }
  } catch (e) {
    if (revision !== itemRevision) return;
    say(e instanceof AppError ? e.message : "물건 목록을 가져오지 못했습니다.", "error");
  }
}

async function save(ev: Event): Promise<void> {
  ev.preventDefault();
  const button = $<HTMLButtonElement>("save");
  if (button.disabled) return;
  updatePreviewSource();
  button.disabled = true;
  const panels = [$("setup"), $("read"), $("preview")];
  for (const panel of panels) panel.inert = true;
  const revision = itemRevision;
  const picked = document.querySelector<HTMLInputElement>('input[name="item"]:checked');
  try {
    const token = await getToken();
    if (revision !== itemRevision) return;
    if (!token) return say("먼저 가져오기 토큰을 저장해 주세요.", "error");
    if (!picked) return say("연결할 물건을 골라 주세요.", "error");
    const v = (id: string) => ($(id) as HTMLInputElement | HTMLSelectElement).value;
    if (!v("priceType")) return say("가격 유형을 골라 주세요.", "error");
    const amount = parseAmount(v("amount"), "KRW");
    if (!amount.ok) return say(amount.error, "error");
    if (amount.minor === 0) return say("금액은 0보다 커야 합니다.", "error");
    if (!v("sourceName").trim()) return say("출처 이름을 입력해 주세요.", "error");
    if (!($("confirm") as HTMLInputElement).checked) return say("내용을 페이지와 대조해 확인했다고 표시해 주세요.", "error");

    say("저장 중입니다. 결과가 나올 때까지 기다려 주세요.");
    const { targetRevision } = picked.dataset;
    const row = await importOne(
      token,
      Number(picked.value),
      toRecord({
        priceType: v("priceType"),
        amount: String(amount.minor),
        productIdentifier: v("productIdentifier"),
        sourceName: v("sourceName"),
        sourceUrl: v("sourceUrl"),
        externalId: v("externalId"),
        memo: v("memo"),
        condition: v("condition"),
        bundleType: v("bundleType"),
        componentsMatch: v("componentsMatch"),
        checkedDate: v("checkedDate"),
      }),
      targetRevision,
    );
    if (revision !== itemRevision) return;
    if (row.ok) {
      rememberDraft();
      $<HTMLInputElement>("confirm").checked = false;
      const link = { href: `${APP_ORIGIN}/items/${picked.value}#price-${row.id}`, label: "앱에서 저장한 가격 자료 열기" };
      say("저장했습니다.", "ok", link);
      // 지난번 물건을 다시 골라도 당시 확인한 대상과 비교한다.
      const label = picked.dataset.label ?? "";
      const last: LastItem = { id: Number(picked.value), label, ...(targetRevision && { targetRevision }) };
      const [remembered] = await Promise.allSettled([chrome.storage.local.set({ [LAST_ITEM_KEY]: last })]);
      if (remembered.status === "rejected" && revision === itemRevision) {
        say("저장했습니다. 다만 지난번 물건을 기억하지 못했습니다. 다음에는 물건을 다시 찾아 주세요.", "ok", link);
      }
    }
    else {
      const href = row.duplicateOf !== undefined ? editUrl(Number(picked.value), row.duplicateOf) : null;
      say(row.error, "error", href ? { href, label: "앱에서 그 자료 열기" } : undefined);
    }
  } catch (e) {
    if (revision !== itemRevision) return;
    if ((e instanceof MissingImportTarget || e instanceof ChangedImportTarget) && picked) {
      missingItems.add(Number(picked.value));
      clearItemChoices();
      say(e.message, "error");
      return;
    }
    if (e instanceof SaveOutcomeUnknown && picked) {
      $<HTMLInputElement>("confirm").checked = false;
      say(e.message, "error", { href: `${APP_ORIGIN}/items/${Number(picked.value)}`, label: "앱에서 이 물건의 자료 확인" });
      return;
    }
    say(e instanceof AppError ? e.message : "저장하지 못했습니다.", "error");
  } finally {
    button.disabled = false;
    for (const panel of panels) panel.inert = false;
  }
}

$("extId").textContent = chrome.runtime.id;
// 문제를 제보할 때 적을 수 있도록 확장 버전을 보여 준다.
$("extVersion").textContent = chrome.runtime.getManifest().version;
void refreshTokenStatus();

async function updateToken(token: string | null): Promise<void> {
  clearItemChoices();
  $<HTMLInputElement>("itemQuery").value = "";
  const panels = [$("setup"), $("preview"), $("read")];
  for (const panel of panels) panel.inert = true;
  try {
    if (token === null) await chrome.storage.local.remove([TOKEN_KEY, LAST_ITEM_KEY]);
    else await chrome.storage.local.set({ [TOKEN_KEY]: token, [LAST_ITEM_KEY]: null });
    missingItems.clear();
    $<HTMLInputElement>("token").value = "";
    await refreshTokenStatus();
    say(token === null ? "토큰을 지웠습니다." : "토큰을 이 브라우저에 저장했습니다.", token === null ? "" : "ok");
  } finally {
    for (const panel of panels) panel.inert = false;
  }
}

$("saveToken").addEventListener("click", () => {
  const token = $<HTMLInputElement>("token").value.trim();
  if (!token) return say("토큰을 붙여 넣어 주세요.", "error");
  void updateToken(token);
});
$("clearToken").addEventListener("click", () => void updateToken(null));
$("readPage").addEventListener("click", async () => {
  const changed = [...draftEdits].some(id => draftBaseline.get(id) !== $<HTMLInputElement | HTMLSelectElement>(id).value);
  if (!$("preview").hidden && changed && !window.confirm("이 화면에서 직접 수정한 내용을 지우고 페이지를 다시 읽을까요?")) return;
  const revision = clearItemChoices();
  $("preview").hidden = true;
  $<HTMLInputElement>("itemQuery").value = "";
  say("");
  const draft = buildDraft(await readActiveTab(), todayYmd());
  if (revision !== itemRevision) return;
  fill(draft);
  await showLastItem(revision);
});
$("itemQuery").addEventListener("input", clearItemChoices);
$("items").addEventListener("change", () => {
  itemRevision++;
  resetComparison();
});
$("itemQuery").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  void findItems();
});
$("findItems").addEventListener("click", () => void findItems());
$("sourceUrl").addEventListener("change", updatePreviewSource);
$("preview").addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
    edited.add(event.target.id);
    if (draftBaseline.has(event.target.id)) draftEdits.add(event.target.id);
  }
  const confirmation = $<HTMLInputElement>("confirm");
  if (event.target !== confirmation && confirmation.checked) {
    confirmation.checked = false;
    say("바꾼 내용을 페이지와 다시 대조하고 확인해 주세요.");
  }
});
$("preview").addEventListener("submit", (ev) => void save(ev));
