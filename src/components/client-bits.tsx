"use client";

import { useActionState, useCallback, useEffect, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import {
  changeImportTokenAction,
  clearImportEventsAction,
  saveExtensionIdAction,
  createSnapshotAction,
  checkSnapshotAction,
  checkDbHealthAction,
  type DbHealthState,
  saveCostPresetAction,
  deleteCostPresetAction,
  deleteTemplateAction,
  saveOfferAction,
  savePostedPriceAction,
  updatePostedPriceAction,
  saveTemplateAction,
  saveSaleResultAction,
  saveTimeValueAction,
  type FormState,
  type ImportTokenState,
} from "@/app/actions";
import { formatMoney } from "@/lib/domain/money";
import { priceViewParams, type PriceView } from "@/lib/domain/price-view";
import { Badge, Field } from "./ui";
import { EditConflictNotice } from "./EditConflictNotice";

/** 텍스트를 클립보드에 복사한다. 실패하면 직접 선택해 복사하라고 안내한다. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "done" | "fail">("idle");
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="btn"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("done");
          } catch {
            setStatus("fail");
          }
        }}
      >
        {label}
      </button>
      <span role="status" className="text-sm text-teal-900">
        {status === "done" ? "복사했습니다" : status === "fail" ? "복사하지 못했습니다. 글을 직접 선택해 복사해 주세요." : ""}
      </span>
    </span>
  );
}

/** 브라우저 인쇄 창을 연다(저장은 PDF로 인쇄를 고르면 된다). */
export function PrintButton() {
  return (
    <button type="button" className="btn-primary no-print" onClick={() => window.print()}>
      인쇄하기
    </button>
  );
}

/** 삭제처럼 되돌릴 수 없는 동작 전에 한 번 확인한다. */
export function ConfirmSubmit({
  message,
  className,
  children,
  name,
  value,
  disabled,
  selectionName,
}: {
  message: string;
  className?: string;
  children: React.ReactNode;
  /** 한 폼에 제출 버튼이 여러 개일 때 어느 버튼인지 서버에 알린다. */
  name?: string;
  value?: string;
  disabled?: boolean;
  /** 일괄 작업에서 빈 선택이면 확인 창 없이 폼의 선택 안내로 보낸다. */
  selectionName?: string;
}) {
  const [ready, setReady] = useState(false);
  const messageId = useId();
  const enhance = useCallback((details: HTMLDetailsElement | null) => {
    // 스크립트가 준비되는 사이에 열었거나 키보드로 이동한 확인란은 그대로 둔다.
    if (details && !details.open && !details.contains(document.activeElement)) setReady(true);
  }, []);
  const style = className ?? "btn-danger";
  if (!ready && !disabled) {
    return (
      <details ref={enhance} suppressHydrationWarning className="min-w-0 max-w-full whitespace-normal">
        <summary className={`${style} cursor-pointer`}>{children}<span aria-hidden="true">…</span></summary>
        <div className="mt-2 max-w-sm space-y-2 text-sm">
          <p id={messageId} className="wrap-anywhere">{message}</p>
          {/* Enter로 폼을 제출해도 접어 둔 확인 버튼이 기본 동작이 되지 않게 한다. */}
          <button type="submit" hidden disabled />
          <button type="submit" name={name} value={value} className={style} aria-describedby={messageId}>
            확인 후 {children}
          </button>
        </div>
      </details>
    );
  }
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={disabled}
      className={style}
      onClick={(ev) => {
        const form = ev.currentTarget.form;
        if (selectionName && form && !new FormData(form).has(selectionName)) return;
        if (!window.confirm(message)) ev.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

/** itemId가 있으면 그 물건의 가격 자료 CSV, 없으면 물건 목록 CSV를 가져온다. */
export { CsvImportForm } from "./CsvImportForm";

type AcceptedOffer = { id: number; amount: number; channel: string; receivedDate: string };
type SaleResultDraft = {
  defaults: Record<string, string>;
  edits: Record<string, string>;
  revision: string;
  appliedOffer?: AcceptedOffer;
  retryOffer?: { id: string; amount: string; channel: string };
};

// 브라우저 기본 제출은 오류가 나면 새 문서를 연다. 이때 서버에서 다시 읽은 판매 결과가
// 작성 중인 초안이나 처음 확인한 제안을 대신하지 않도록 제출값을 복원한다.
function restoreSaleDraft(state: FormState, initial: Record<string, string>): SaleResultDraft | null {
  if (state.ok || !state.values) return null;
  const edits = { ...state.values };
  const draft: SaleResultDraft = { defaults: initial, edits, revision: edits.expectedResult ?? "" };
  if (edits.onlyOfferId) {
    if (state.errors?.offer) {
      if (edits.amount === edits.offerAmount) delete edits.amount;
      if (edits.channel === edits.offerChannel) delete edits.channel;
    } else {
      draft.retryOffer = { id: edits.onlyOfferId, amount: edits.offerAmount ?? "", channel: edits.offerChannel ?? "" };
    }
  }
  return draft;
}

export function SaleResultForm({ itemId, initial, acceptedOffers, expectedResult }: {
  itemId: number;
  initial: Record<string, string>;
  acceptedOffers: AcceptedOffer[];
  expectedResult: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSaleResultAction, {});
  const [draft, setDraft] = useState(() => restoreSaleDraft(state, initial));
  const [seen, setSeen] = useState(state);
  const [selectedOfferId, setSelectedOfferId] = useState("");
  if (seen !== state) {
    setSeen(state);
    if (state.ok) setDraft(null);
    else if (state.errors?.offer) {
      if (draft?.retryOffer) setDraft(restoreSaleDraft(state, initial));
      else if (draft?.appliedOffer) setDraft({ ...draft, appliedOffer: undefined });
    } else if (state.values && !draft && (!state.values.onlyOfferId || state.stale)) {
      setDraft({ defaults: initial, edits: state.values, revision: state.values.expectedResult ?? expectedResult });
    }
  } else if (draft?.revision === expectedResult && draft.defaults !== initial) {
    setDraft({ ...draft, defaults: initial });
  }
  // 최신 제안은 수정하지 않은 칸에만 반영한다. 판매 결과가 바뀌면 직전 기본값과 작성값을 함께 보존한다.
  const defaults = draft?.defaults ?? initial;
  const applied = draft?.appliedOffer;
  const source = applied ?? (acceptedOffers.length === 1 ? acceptedOffers[0] : undefined);
  const usedOffer = draft?.retryOffer ?? (draft?.edits.channel === undefined || draft?.edits.amount === undefined ? source : undefined);
  const v: Record<string, string> = { ...defaults, ...(applied && { channel: applied.channel, amount: String(applied.amount) }), ...draft?.edits };
  const revision = draft?.revision ?? expectedResult;
  const stale = state.stale || revision !== expectedResult;
  const message = stale
    ? "다른 화면에서 판매 결과가 바뀌었습니다. 최신 결과를 확인해 주세요."
    : state.ok && state.values?.expectedResult !== expectedResult ? undefined : state.errors?.offer ?? state.message;
  const e = state.errors ?? {};
  const costDefaults = (!state.ok && state.values) || defaults;
  const selectedOffer = acceptedOffers.length === 1
    ? acceptedOffers[0]
    : acceptedOffers.find((offer) => String(offer.id) === selectedOfferId);
  const edit = (changes: Record<string, string>) => {
    setDraft((current) => ({
      defaults: current?.defaults ?? initial,
      edits: { ...current?.edits, ...changes },
      revision: current?.revision ?? expectedResult,
      appliedOffer: current?.appliedOffer,
      retryOffer: current?.retryOffer,
    }));
  };
  const input = (name: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      id={`result-${name}`}
      name={name}
      className="input"
      value={v[name] ?? ""}
      readOnly={pending}
      onChange={(ev) => edit({ [name]: ev.currentTarget.value })}
      aria-invalid={e[name] ? true : undefined}
      aria-describedby={e[name] ? `result-${name}-error` : undefined}
      {...props}
    />
  );
  return (
    <form action={action} className="space-y-3" noValidate>
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="expectedResult" value={revision} />
      {usedOffer ? <>
        <input type="hidden" name={applied ? "appliedOfferId" : "onlyOfferId"} value={usedOffer.id} />
        <input type="hidden" name="offerAmount" value={usedOffer.amount} />
        <input type="hidden" name="offerChannel" value={usedOffer.channel} />
      </> : null}
      {acceptedOffers.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <Field label="받기로 한 제안" name="result-offer">
            <select
              id="result-offer"
              className="input"
              disabled={pending}
              value={selectedOffer ? String(selectedOffer.id) : ""}
              onChange={(ev) => setSelectedOfferId(ev.currentTarget.value)}
            >
              {acceptedOffers.length > 1 ? <option value="">제안을 골라 주세요</option> : null}
              {acceptedOffers.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.receivedDate} · {offer.channel || "판매처 미기록"} · {formatMoney(offer.amount)}
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            className="btn justify-self-start"
            disabled={!selectedOffer || pending}
            onClick={() => {
              if (!selectedOffer) return;
              const edits = { ...draft?.edits };
              delete edits.channel;
              delete edits.amount;
              setDraft({ defaults, revision, edits, appliedOffer: selectedOffer });
            }}
          >
            제안 내용 적용
          </button>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="판매처" name="result-channel" error={e.channel} required>
          {input("channel", { placeholder: "예: 직거래, ○○마켓, ○○서점 매입" })}
        </Field>
        <Field label="판매일" name="result-soldDate" error={e.soldDate} required>
          {input("soldDate", { type: "date" })}
        </Field>
        <Field label="실제 판매금액 (원)" name="result-amount" error={e.amount} required>
          {input("amount", { inputMode: "numeric" })}
        </Field>
        <Field label="실제 든 비용 합계 (원)" name="result-costTotal" error={e.costTotal} hint="없으면 0, 모르면 비워 두세요.">
          {input("costTotal", { inputMode: "numeric", placeholder: "모르면 비워 두기" })}
        </Field>
        <Field label="실제로 들인 시간 (분)" name="result-minutesSpent" error={e.minutesSpent}>
          {input("minutesSpent", { inputMode: "numeric" })}
        </Field>
        <Field label="메모" name="result-memo" error={e.memo}>
          {input("memo")}
        </Field>
      </div>
      <details
        className="rounded-md border border-stone-200 p-3 text-sm"
        open={["feeActual", "shippingActual", "packingActual", "transportActual"].some((k) => costDefaults[k] || e[k])}
      >
        <summary className="cursor-pointer text-stone-700">실제 비용을 항목별로 적기 (선택)</summary>
        <p className="mt-2 text-xs text-stone-600">
          어느 비용을 잘못 어림했는지 보려면 항목별로 적어 주세요. 없으면 0, 모르면 비워 두세요. 네 항목을 모두 적으면 합계는 그 합으로 저장됩니다.
        </p>
        <div className="mt-2 grid gap-3 sm:grid-cols-4">
          <Field label="수수료" name="result-feeActual" error={e.feeActual}>
            {input("feeActual", { inputMode: "numeric" })}
          </Field>
          <Field label="내가 낸 배송비" name="result-shippingActual" error={e.shippingActual}>
            {input("shippingActual", { inputMode: "numeric" })}
          </Field>
          <Field label="포장비" name="result-packingActual" error={e.packingActual}>
            {input("packingActual", { inputMode: "numeric" })}
          </Field>
          <Field label="교통비" name="result-transportActual" error={e.transportActual}>
            {input("transportActual", { inputMode: "numeric" })}
          </Field>
        </div>
      </details>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn-primary" disabled={pending || stale}>
          {pending ? "저장 중…" : "판매 결과 저장"}
        </button>
        <span role="status" className={state.ok && !stale ? "text-sm text-teal-900" : "text-sm text-red-800"}>
          {message}
        </span>
      </div>
      {stale ? (
        <div className="space-y-1 text-sm">
          <p>입력한 내용을 보관하려면 먼저 복사해 주세요.</p>
          <a href={`/items/${itemId}#result`} target="_blank" rel="noopener" className="btn">최신 결과를 새 탭에서 보기</a>
          <button type="button" className="btn" onClick={() => window.location.reload()}>최신 결과 불러오기</button>
        </div>
      ) : null}
    </form>
  );
}

/** 내 비용 묶음 만들기·고치기. 빈칸은 모름으로 저장한다. */
export function CostPresetForm({ presetId, initial, isDemo, editRevision }: { presetId?: number; initial: Record<string, string>; isDemo: boolean; editRevision?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveCostPresetAction, {});
  const [openedMode] = useState(state.values?.formMode ?? (isDemo ? "demo" : "real"));
  const [openedRevision] = useState(editRevision);
  const revision = state.values?.editRevision ?? openedRevision ?? "";
  const v = state.values ?? initial;
  const e = state.errors ?? {};
  const p = presetId === undefined ? "preset-new" : `preset-${presetId}`;
  const [feeMode, setFeeMode] = useState(v.feeMode === "RATE" ? "RATE" : "AMOUNT");
  const [feeAmount, setFeeAmount] = useState(v.feeAmount ?? "");
  const [feeRate, setFeeRate] = useState(v.feeRate ?? "");
  const [seq, setSeq] = useState(0);
  const [seen, setSeen] = useState<FormState>(state);
  if (seen !== state) {
    setSeen(state);
    if (state.ok && presetId === undefined) {
      setSeq(seq + 1);
      setFeeMode("AMOUNT");
      setFeeAmount("");
      setFeeRate("");
    }
  }
  const input = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} name={`${p}-${name}`} error={e[name]} hint={hint}>
      <input
        id={`${p}-${name}`}
        name={name}
        className="input"
        readOnly={pending}
        defaultValue={props.value === undefined ? v[name] ?? "" : undefined}
        aria-invalid={e[name] ? true : undefined}
        aria-describedby={e[name] ? `${p}-${name}-error` : undefined}
        {...props}
      />
    </Field>
  );
  return (
    <>
    <form action={action} className="space-y-3" noValidate key={`${seq}-${JSON.stringify(state.values ?? {})}`}>
      <input type="hidden" name="formMode" value={openedMode} />
      <input type="hidden" name="editRevision" value={revision} />
      {presetId !== undefined ? <input type="hidden" name="presetId" value={presetId} /> : null}
      {input("name", "묶음 이름", { maxLength: 50 }, "예: 택배 거래, 편의점 택배, 직거래")}
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-stone-800">수수료</legend>
        <div className="mb-2 flex gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="radio" disabled={pending} name="feeMode" value="AMOUNT" checked={feeMode === "AMOUNT"} onChange={() => setFeeMode("AMOUNT")} />
            금액(원)
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" disabled={pending} name="feeMode" value="RATE" checked={feeMode === "RATE"} onChange={() => setFeeMode("RATE")} />
            비율(%)
          </label>
        </div>
        {feeMode === "AMOUNT"
          ? input("feeAmount", "수수료 금액 (원)", { inputMode: "numeric", placeholder: "모르면 비워 두기", value: feeAmount, onChange: (ev) => setFeeAmount(ev.target.value) })
          : input("feeRate", "수수료율 (%)", { inputMode: "decimal", placeholder: "예: 3.5", value: feeRate, onChange: (ev) => setFeeRate(ev.target.value) }, "판매처의 최신 공식 안내를 확인해 직접 입력하세요.")}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-4">
        {input("shipping", "내가 내는 배송비", { inputMode: "numeric", placeholder: "모르면 비워 두기" })}
        {input("packing", "포장비", { inputMode: "numeric", placeholder: "모르면 비워 두기" })}
        {input("transport", "교통비", { inputMode: "numeric", placeholder: "모르면 비워 두기" })}
        {input("expectedMinutes", "예상 소요시간 (분)", { inputMode: "numeric" })}
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className={presetId === undefined ? "btn-primary" : "btn"} disabled={pending || state.stale}>
          {pending ? "저장 중…" : presetId === undefined ? "묶음 만들기" : "묶음 저장"}
        </button>
        <span role="status" className={state.ok ? "text-sm text-teal-900" : "text-sm text-red-800"}>
          {state.stale ? null : state.message}
        </span>
      </div>
      {state.stale && state.message ? <EditConflictNotice message={state.message} href="#list" /> : null}
    </form>
    {presetId !== undefined ? <ReviewedDeleteForm action={deleteCostPresetAction} field="presetId" id={presetId} revision={revision}
      message={`‘${v.name}’ 묶음을 지울까요? 이미 만든 계산은 바뀌지 않습니다.`} label="묶음 지우기" /> : null}
    </>
  );
}

/** 백업 사본 만들기 버튼과 결과 안내. */
export function SnapshotButton() {
  const [state, action, pending] = useActionState<FormState, FormData>(createSnapshotAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <button type="submit" className="btn-primary" disabled={pending}>
        {pending ? "만드는 중…" : "지금 백업 사본 만들기"}
      </button>
      <span role="status" className={state.ok ? "text-sm text-teal-900" : "text-sm text-red-800"} data-testid="snapshot-status">
        {state.message}
      </span>
    </form>
  );
}

export function SnapshotCheckButton({ name }: { name: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(checkSnapshotAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="name" value={name} />
      <button type="submit" className="btn px-2 py-1 text-xs" disabled={pending}>
        {pending ? "검사 중…" : "복구 전 검사"}
      </button>
      <span role="status" className={state.ok ? "text-teal-900" : "text-red-800"}>
        {pending ? "" : state.message}
      </span>
    </form>
  );
}

/** 설정 화면의 DB 점검 버튼과 결과. */
export function DbHealthButton() {
  const [state, action, pending] = useActionState<DbHealthState, FormData>(checkDbHealthAction, {});
  const r = state.report;
  return (
    <div className="space-y-3">
      <form action={action}>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "점검하는 중…" : "지금 점검하기"}
        </button>
      </form>
      <div role="status" data-testid="db-health">
        {r ? (
          <>
            <p className={r.ok ? "font-medium text-teal-900" : "font-medium text-red-800"}>
              {r.ok ? "모든 점검을 통과했습니다." : "문제가 있는 항목이 있습니다. 고치기 전에 백업 사본을 먼저 만들어 두세요."}{" "}
              <span className="font-normal text-stone-600">({state.checkedAt})</span>
            </p>
            <ul className="mt-2 space-y-1">
              {r.checks.map((c) => (
                <li key={c.key} data-testid={`db-health-${c.key}`} className="flex flex-wrap gap-x-2">
                  <span aria-hidden className={c.ok ? "text-teal-800" : "text-red-800"}>
                    {c.ok ? "✓" : "✗"}
                  </span>
                  <span>{c.label}:</span>
                  <span className={c.ok ? "text-stone-700" : "font-medium text-red-800"}>{c.ok ? c.detail : `문제 있음 — ${c.detail}`}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** 판매글 템플릿 만들기·고치기. */
export function TemplateForm({ templateId, initial, isDemo, editRevision }: { templateId?: number; initial: Record<string, string>; isDemo: boolean; editRevision?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveTemplateAction, {});
  const [openedMode] = useState(state.values?.formMode ?? (isDemo ? "demo" : "real"));
  const [openedRevision] = useState(editRevision);
  const revision = state.values?.editRevision ?? openedRevision ?? "";
  const v = state.values ?? initial;
  const e = state.errors ?? {};
  const p = templateId === undefined ? "tpl-new" : `tpl-${templateId}`;
  const [seq, setSeq] = useState(0);
  const [seen, setSeen] = useState<FormState>(state);
  if (seen !== state) {
    setSeen(state);
    if (state.ok && templateId === undefined) setSeq(seq + 1);
  }
  return (
    <>
    <form action={action} className="space-y-3" noValidate key={`${seq}-${JSON.stringify(state.values ?? {})}`}>
      <input type="hidden" name="formMode" value={openedMode} />
      <input type="hidden" name="editRevision" value={revision} />
      {templateId !== undefined ? <input type="hidden" name="templateId" value={templateId} /> : null}
      <Field label="템플릿 이름" name={`${p}-name`} error={e.name} required hint="예: 짧은 채팅용, 택배 거래용">
        <input
          id={`${p}-name`}
          name="name"
          readOnly={pending}
          className="input"
          maxLength={50}
          defaultValue={v.name ?? ""}
          aria-invalid={e.name ? true : undefined}
          aria-describedby={e.name ? `${p}-name-error` : undefined}
        />
      </Field>
      <Field label="본문" name={`${p}-body`} error={e.body} required>
        <textarea
          id={`${p}-body`}
          name="body"
          readOnly={pending}
          className="input min-h-36 font-sans"
          maxLength={2000}
          defaultValue={v.body ?? ""}
          aria-invalid={e.body ? true : undefined}
          aria-describedby={e.body ? `${p}-body-error` : undefined}
        />
      </Field>
      <div className="flex items-center gap-3">
        <button type="submit" className={templateId === undefined ? "btn-primary" : "btn"} disabled={pending || state.stale}>
          {pending ? "저장 중…" : templateId === undefined ? "템플릿 만들기" : "템플릿 저장"}
        </button>
        <span role="status" className={state.ok ? "text-sm text-teal-900" : "text-sm text-red-800"}>
          {state.stale ? null : state.message}
        </span>
      </div>
      {state.stale && state.message ? <EditConflictNotice message={state.message} href="#list" /> : null}
    </form>
    {templateId !== undefined ? <ReviewedDeleteForm action={deleteTemplateAction} field="templateId" id={templateId} revision={revision}
      message={`‘${v.name}’ 템플릿을 지울까요?`} label="템플릿 지우기" /> : null}
    </>
  );
}

type PostedPriceEdit = { id: number; revision: string; initial: Record<string, string>; listQuery: string; view: PriceView; detailHref: string };
type DatedAmountFormProps = {
  itemId: number;
  today: string;
  channelNames: string[];
};

/** 날짜·금액·판매처·메모를 받는 작은 기록 폼(받은 제안, 올린 가격). 저장에 성공하면 비운다. */
function DatedAmountForm({
  itemId,
  today,
  channelNames,
  serverAction,
  prefix,
  dateField,
  labels,
  edit,
}: DatedAmountFormProps & {
  serverAction: (prev: FormState, fd: FormData) => Promise<FormState>;
  prefix: string;
  dateField: string;
  labels: { date: string; amount: string; channel: string; channelHint: string; memoHint: string; submit: string };
  edit?: PostedPriceEdit;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(serverAction, {});
  const [openedEdit] = useState(edit);
  const v = state.values ?? openedEdit?.initial ?? { [dateField]: today };
  const e = state.errors ?? {};
  const [seq, setSeq] = useState(0);
  const [seen, setSeen] = useState<FormState>(state);
  if (seen !== state) {
    setSeen(state);
    if (state.ok) setSeq(seq + 1);
  }
  const input = (name: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      id={`${prefix}-${name}`}
      name={name}
      className="input"
      defaultValue={v[name] ?? ""}
      readOnly={pending}
      aria-invalid={e[name] ? true : undefined}
      aria-describedby={e[name] ? `${prefix}-${name}-error` : undefined}
      {...props}
    />
  );
  return (
    <form action={action} className="space-y-3" noValidate key={`${seq}-${JSON.stringify(state.values ?? {})}`}>
      <input type="hidden" name="itemId" value={itemId} />
      {openedEdit ? <>
        <input type="hidden" name="postedPriceId" value={openedEdit.id} />
        <input type="hidden" name="editRevision" value={state.values ? state.values.editRevision ?? "" : openedEdit.revision} />
        <input type="hidden" name="list" value={openedEdit.listQuery} />
        {Array.from(priceViewParams(openedEdit.view), ([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      </> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={labels.date} name={`${prefix}-${dateField}`} error={e[dateField]} required>
          {input(dateField, { type: "date" })}
        </Field>
        <Field label={labels.amount} name={`${prefix}-amount`} error={e.amount} required>
          {input("amount", { inputMode: "numeric" })}
        </Field>
        <Field label={labels.channel} name={`${prefix}-channel`} error={e.channel} hint={labels.channelHint}>
          {input("channel", { maxLength: 100, list: channelNames.length > 0 ? `${prefix}-channel-names` : undefined })}
        </Field>
      </div>
      {channelNames.length > 0 ? (
        <datalist id={`${prefix}-channel-names`}>
          {channelNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      ) : null}
      <Field label="메모 (선택)" name={`${prefix}-memo`} error={e.memo} hint={labels.memoHint}>
        {input("memo", { maxLength: 500 })}
      </Field>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn" disabled={pending || state.stale}>
          {pending ? "저장 중…" : labels.submit}
        </button>
        <span role="status" className={state.ok ? "text-sm text-teal-900" : "text-sm text-red-800"}>
          {state.stale ? null : state.message}
        </span>
      </div>
      {openedEdit && state.stale && state.message ? <EditConflictNotice message={state.message} href={openedEdit.detailHref} /> : null}
    </form>
  );
}

/** 받은 제안 기록. 상대방 닉네임·연락처를 적는 칸은 없다. */
export function OfferForm(props: DatedAmountFormProps) {
  return (
    <DatedAmountForm
      {...props}
      serverAction={saveOfferAction}
      prefix="offer"
      dateField="receivedDate"
      labels={{
        date: "제안받은 날짜",
        amount: "제안 금액 (원)",
        channel: "어디서 받았나 (선택)",
        channelHint: "판매처 이름. 같은 이름의 계산이 있으면 그 비용으로 따져 봅니다.",
        memoHint: "조건만 적어 주세요(예: 직거래 희망). 상대방 닉네임·연락처는 적지 마세요.",
        submit: "제안 기록",
      }}
    />
  );
}

/** 내 판매글에 올린 가격 기록. */
export function PostedPriceForm(props: DatedAmountFormProps & { edit?: PostedPriceEdit }) {
  return (
    <DatedAmountForm
      {...props}
      serverAction={props.edit ? updatePostedPriceAction : savePostedPriceAction}
      prefix="posted"
      dateField="postedDate"
      labels={{
        date: "올린(바꾼) 날짜",
        amount: "올린 가격 (원)",
        channel: "어디에 올렸나 (선택)",
        channelHint: "판매처 이름",
        memoHint: "예: 가격 내림, 끌어올림",
        submit: props.edit ? "수정 저장" : "올린 가격 기록",
      }}
    />
  );
}

/** 배분 화면의 시간당 가치 입력. 비워 두면 모름(null), 0은 "시간을 공짜로 본다". */
export function TimeValueForm({ initial, isDemo }: { initial: number | null; isDemo: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveTimeValueAction, {});
  const [openedMode] = useState(state.values?.formMode ?? (isDemo ? "demo" : "real"));
  const [openedValue] = useState(String(initial ?? ""));
  const value = state.values?.timeValuePerHour ?? openedValue;
  const error = state.errors?.timeValuePerHour;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate key={JSON.stringify(state.values ?? {})}>
      <input type="hidden" name="formMode" value={openedMode} />
      <input type="hidden" name="expectedTimeValue" value={state.values?.expectedTimeValue ?? openedValue} />
      <div className="min-w-0 flex-1 sm:max-w-xs">
        <Field
          label="내 시간은 시간당 (원)"
          name="timeValuePerHour"
          error={error}
          hint="직접 판매에 쓰는 시간을 얼마로 볼지 내가 정합니다. 모르면 비워 두세요(앱이 정하지 않습니다)."
        >
          <input
            id="timeValuePerHour"
            name="timeValuePerHour"
            readOnly={pending}
            className="input"
            inputMode="numeric"
            placeholder="예: 10000"
            defaultValue={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "timeValuePerHour-error" : "timeValuePerHour-hint"}
          />
        </Field>
      </div>
      <div className="flex items-center gap-3 pb-6">
        <button type="submit" className="btn-primary" disabled={pending}>
          {pending ? "저장 중…" : state.stale ? "현재 값 확인 후 다시 저장" : "시간당 가치 저장"}
        </button>
        <span role="status" className={state.ok ? "text-sm text-teal-900" : "text-sm text-red-800"}>
          {state.message}
        </span>
      </div>
    </form>
  );
}

export function ImportLogClearForm({ revision }: { revision: string }) {
  const [message, action, pending] = useActionState(clearImportEventsAction, "");
  return (
    <form action={action}>
      {revision ? (
        <>
          <input type="hidden" name="reviewedRevision" value={revision} />
          <ConfirmSubmit disabled={pending} message="보관 중인 가져오기 API 사용 기록을 모두 지울까요?" className="btn-danger px-2 py-1 text-xs">
            기록 비우기
          </ConfirmSubmit>
        </>
      ) : null}
      {message ? <p role="status" className="mt-1">{message}</p> : null}
    </form>
  );
}

/** 가져오기 토큰 만들기·재발급. 토큰 원문은 만든 직후 이 화면에서 한 번만 보인다. */
export function ImportTokenForm({ hasToken, generation, createdAt }: { hasToken: boolean; generation: number; createdAt: string | null }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<ImportTokenState, FormData>(changeImportTokenAction, {});
  const channel = useRef<BroadcastChannel | null>(null);
  const [otherGeneration, setOtherGeneration] = useState(0);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const updates = new BroadcastChannel("resale-helper.import-token-generation");
    channel.current = updates;
    updates.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data === "number" && Number.isSafeInteger(data) && data > 0) {
        setOtherGeneration(current => Math.max(current, data));
      }
    };
    return () => {
      updates.close();
      channel.current = null;
    };
  }, []);
  useEffect(() => {
    if (state.generation !== undefined) channel.current?.postMessage(state.generation);
  }, [state.generation]);
  const needsRefresh = otherGeneration > generation;
  const currentToken = hasToken && state.generation === generation && !needsRefresh ? state.token : undefined;
  const message = state.token && !currentToken ? "다른 탭에서 토큰 설정이 바뀌어 이전 토큰을 숨겼습니다."
    : !needsRefresh && (state.generation === undefined || state.generation === generation) ? state.message : undefined;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {needsRefresh ? <Badge tone="amber">가져오기 API 상태 확인 필요</Badge>
          : hasToken ? <Badge tone="teal">가져오기 API 켜짐</Badge> : <Badge>가져오기 API 꺼짐</Badge>}
        <p data-testid="token-status" className="text-stone-700">
          {needsRefresh ? "다른 탭에서 토큰 설정을 변경했습니다."
            : hasToken ? `토큰 있음 (만든 시각: ${createdAt ?? "기록 없음"} UTC)` : "토큰 없음"}
        </p>
        {needsRefresh ? <button type="button" className="btn" onClick={() => router.refresh()}>현재 상태 확인</button> : null}
      </div>
      <form action={action} className="flex flex-wrap items-start gap-3">
        <input type="hidden" name="tokenGeneration" value={generation} />
        {hasToken ? (
          <>
            <ConfirmSubmit name="operation" value="issue" className="btn" disabled={pending} message="재발급하면 지금 쓰는 토큰은 바로 못 쓰게 됩니다. 계속할까요?">토큰 재발급</ConfirmSubmit>
            <ConfirmSubmit name="operation" value="revoke" disabled={pending} message="토큰을 폐기하면 가져오기 API가 꺼집니다. 계속할까요?">토큰 폐기</ConfirmSubmit>
          </>
        ) : (
          <button type="submit" name="operation" value="issue" className="btn-primary" disabled={pending}>토큰 만들기</button>
        )}
      </form>
      {pending ? <p role="status">토큰 설정을 변경하는 중…</p> : null}
      {currentToken ? (
        <div className="notice space-y-2" data-testid="new-token">
          <p>{state.message}</p>
          <code className="block break-all rounded border border-stone-300 bg-white px-2 py-1 text-sm" data-testid="token-value">
            {currentToken}
          </code>
          <CopyButton key={generation} text={currentToken} label="토큰 복사" />
        </div>
      ) : !pending && message ? <p role="status">{message}</p> : null}
    </div>
  );
}

export function ExtensionIdForm({ initial }: { initial: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveExtensionIdAction, {});
  const [openedValue] = useState(initial ?? "");
  const value = state.values?.extensionId ?? openedValue;
  const expected = state.values ? state.values.expectedExtensionId : openedValue;
  const error = state.errors?.extensionId;
  return (
    <form action={action} className="space-y-3" noValidate key={JSON.stringify(state.values ?? {})}>
      {expected !== undefined && <input type="hidden" name="expectedExtensionId" value={expected} />}
      <Field
        label="허용할 확장 ID"
        name="extensionId"
        error={error}
        hint="확장 팝업 아래쪽이나 chrome://extensions 에 보이는 32자 ID. 비워 두면 확장에서 보내는 요청을 모두 거부합니다."
      >
        <input
          id="extensionId"
          name="extensionId"
          readOnly={pending}
          className="input font-mono"
          defaultValue={value}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "extensionId-error" : "extensionId-hint"}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "저장 중…" : state.stale ? "현재 값 확인 후 다시 저장" : "확장 ID 저장"}
        </button>
        <span role="status" className={state.ok ? "text-sm text-teal-900" : "min-w-0 break-all text-sm text-red-800"}>
          {state.message}
        </span>
      </div>
    </form>
  );
}

function BulkItemControls({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <fieldset disabled={pending} aria-busy={pending} aria-label="물건 일괄 작업" className="min-w-0 space-y-4">
      {children}
    </fieldset>
  );
}

/** 빈 제출의 응답이 뒤늦게 도착해 새로 고른 물건까지 선택 해제하지 않도록 한다. */
export function BulkItemsForm({ action, children }: { action: (fd: FormData) => Promise<void>; children: React.ReactNode }) {
  return (
    <form
      id="bulk-items"
      action={action}
      data-testid="bulk-items"
      onSubmit={(event) => {
        if (!new FormData(event.currentTarget).has("itemIds")) {
          event.preventDefault();
          document.querySelector<HTMLInputElement>('input[form="bulk-items"][name="itemIds"]')?.focus();
        }
      }}
    >
      <BulkItemControls>{children}</BulkItemControls>
    </form>
  );
}

/**
 * 한꺼번에 다루기 폼의 "모두 선택 / 선택 해제". 화면에 보이는 선택 칸(form 속성이 formId인 것)만 바꾼다.
 * 자바스크립트가 없으면 보이지 않아도 된다(칸을 하나씩 고를 수 있다).
 */
export function SelectAllToggle({ formId, name }: { formId: string; name: string }) {
  const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${formId}"][name="${name}"]`));
  return (
    <span className="inline-flex gap-1">
      <button type="button" className="btn px-2 py-1 text-xs" onClick={() => boxes().forEach((b) => (b.checked = true))}>
        모두 선택
      </button>
      <button type="button" className="clear-selection btn px-2 py-1 text-xs" onClick={() => boxes().forEach((b) => (b.checked = false))}>
        선택 해제
      </button>
    </span>
  );
}

/** 삭제할 내용이 바뀌면 최신 자료를 먼저 확인한다. */
export function ReviewedDeleteForm({ action: submit, field, id, itemId, revision, message, label, href = "#list", listQuery }: {
  action: (previous: FormState, data: FormData) => Promise<FormState>;
  field: "presetId" | "templateId" | "postedPriceId" | "itemId"; id: number; itemId?: number; revision: string; message: string; label: string; href?: string; listQuery?: string;
}) {
  const [state, action, pending] = useActionState(submit, {});
  return (
    <form action={action} className="min-w-0 whitespace-normal">
      <input type="hidden" name={field} value={id} />
      {itemId !== undefined ? <input type="hidden" name="itemId" value={itemId} /> : null}
      {listQuery ? <input type="hidden" name="list" value={listQuery} /> : null}
      <input type="hidden" name="editRevision" value={revision} />
      <ConfirmSubmit message={message} disabled={pending || state.stale} className={field === "itemId" ? "btn-danger" : "btn-danger px-2 py-1 text-xs"}>{label}</ConfirmSubmit>
      {state.stale && state.message ? <EditConflictNotice message={state.message} href={href} /> : null}
    </form>
  );
}
