"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { saveItemAction, type FormState } from "@/app/actions";
import { EditConflictNotice } from "./EditConflictNotice";
import { IsbnScanner } from "./IsbnScanner";
import { Field } from "./ui";
import { itemDetailHref, withInventoryList } from "@/lib/domain/next-step";
import { normalizeIsbn } from "@/lib/domain/isbn";
import { lookupDeviceModel } from "@/lib/domain/model-lookup";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  CONDITIONS,
  CONDITION_LABEL,
  ITEM_STATUSES,
  ITEM_STATUS_LABEL,
} from "@/lib/domain/types";

type LookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string };

const TRI_OPTIONS = [
  { value: "UNKNOWN", label: "모름" },
  { value: "YES", label: "있음" },
  { value: "NO", label: "없음" },
];

function modelFor(category: string | undefined, identifier = "") {
  if (category === "CONSOLE" || category === "ELECTRONICS") return lookupDeviceModel(category, identifier);
}

export function ItemForm({ initial, itemId, newItemMode, editRevision, hasSaleResult = false, listQuery = "" }: {
  initial: Record<string, string>;
  itemId?: number;
  newItemMode?: "demo" | "real";
  editRevision?: string;
  hasSaleResult?: boolean;
  listQuery?: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveItemAction, {});
  const [openedRevision] = useState(state.values ? state.values.editRevision ?? "" : editRevision);
  const [openedMode] = useState(state.values?.newItemMode ?? newItemMode);
  const base = state.values ?? initial;
  // 제어 입력: 카테고리에 따라 보이는 항목이 달라지고, 서지정보 조회 결과로 값을 채워야 한다.
  const [v, setV] = useState<Record<string, string>>(base);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    if (state.values) setV(state.values);
  }
  const [lookup, setLookup] = useState<LookupState>({ kind: "idle" });
  const lookupRequest = useRef<AbortController | null>(null);
  const appliedModelName = useRef<string | null>(null);
  const appliedBookFields = useRef<Record<string, string>>({});
  const lookupEdits = useRef<Record<string, string>>({});
  useEffect(() => () => lookupRequest.current?.abort(), []);
  const e = state.errors ?? {};
  const isBook = v.category === "BOOK";
  const deviceModel = modelFor(v.category, v.identifier);
  const set = (k: string) => (ev: { target: { value: string } }) => {
    updateField(k, ev.target.value);
  };

  function updateField(k: string, value: string) {
    lookupEdits.current[k] = value;
    delete appliedBookFields.current[k];
    if (v.category === "BOOK" && (k === "identifier" || k === "category")) {
      const before = normalizeIsbn(v.identifier ?? "");
      const after = normalizeIsbn(k === "identifier" ? value : v.identifier ?? "");
      const sameBook = (k !== "category" || value === "BOOK") && before.ok && after.ok && before.isbn13 === after.isbn13;
      if (!sameBook) {
        const applied = appliedBookFields.current;
        appliedBookFields.current = {};
        setV((current) => {
          const next = { ...current };
          for (const [field, previous] of Object.entries(applied)) {
            if (next[field] === previous) next[field] = "";
          }
          return next;
        });
      }
    }
    if (k === "name") appliedModelName.current = null;
    if (k === "identifier" || k === "category") {
      lookupRequest.current?.abort();
      setLookup({ kind: "idle" });
      const previous = appliedModelName.current;
      if (previous !== null) {
        const category = k === "category" ? value : v.category;
        const code = k === "identifier" ? value : v.identifier;
        if (modelFor(category, code)?.name !== previous) {
          appliedModelName.current = null;
          setV((p) => ({ ...p, [k]: value, name: p.name === previous ? "" : p.name ?? "" }));
          return;
        }
      }
    }
    setV((p) => ({ ...p, [k]: value }));
  }

  async function runLookup() {
    lookupRequest.current?.abort();
    const request = new AbortController();
    lookupRequest.current = request;
    lookupEdits.current = {};
    setLookup({ kind: "loading" });
    try {
      const res = await fetch(`/api/books/lookup?isbn=${encodeURIComponent(v.identifier ?? "")}`, { signal: request.signal });
      const json = (await res.json()) as {
        status: string;
        message?: string;
        isbn13?: string;
        providerLabel?: string;
        data?: { title: string; author: string | null; publisher: string | null; edition: string | null };
      };
      if (request.signal.aborted) return;
      if (json.status === "invalid") return setLookup({ kind: "error", text: json.message ?? "ISBN을 확인해 주세요." });
      const isbn13 = json.isbn13;
      if (isbn13) setV((p) => ({ ...p, identifier: isbn13 }));
      if (json.status === "found" && json.data) {
        const d = json.data;
        const filled: Record<string, string> = {};
        const fields = { name: d.title, author: d.author, publisher: d.publisher, edition: d.edition };
        for (const [field, value] of Object.entries(fields)) {
          const currentValue = Object.hasOwn(lookupEdits.current, field) ? lookupEdits.current[field] : v[field];
          if (value != null && currentValue === v[field] && currentValue !== value) {
            filled[field] = value;
            appliedBookFields.current[field] = value;
          }
        }
        setV((current) => ({ ...current, ...filled }));
        return setLookup({
          kind: "info",
          text: `${json.providerLabel}에서 서지정보를 가져왔습니다. 내 책의 제목·판본과 같은지 꼭 확인해 주세요. (가격 정보는 조회하지 않습니다)`,
        });
      }
      if (json.status === "not_found")
        return setLookup({ kind: "info", text: "서지정보를 찾지 못했습니다. 제목·저자·판본을 직접 입력해 주세요." });
      if (json.status === "disabled")
        return setLookup({ kind: "info", text: "외부 조회가 꺼져 있습니다. 직접 입력해 주세요." });
      setLookup({
        kind: "error",
        text: `서지정보 조회에 실패했습니다(${json.message ?? "알 수 없는 오류"}). 직접 입력으로 계속할 수 있습니다.`,
      });
    } catch {
      if (request.signal.aborted) return;
      setLookup({ kind: "error", text: "서지정보 조회에 실패했습니다. 직접 입력으로 계속할 수 있습니다." });
    }
  }

  const input = (name: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      id={name}
      name={name}
      className="input"
      value={v[name] ?? ""}
      onChange={set(name)}
      aria-invalid={e[name] ? true : undefined}
      aria-describedby={e[name] ? `${name}-error` : undefined}
      {...props}
    />
  );

  // 실패한 제출 뒤에도 select의 화면 값과 보존한 초안이 일치하도록 기본 초기화를 막는다.
  return (
    <form action={action} onSubmitCapture={() => {
      lookupRequest.current?.abort();
      if (lookup.kind === "loading") setLookup({ kind: "idle" });
    }} onReset={event => event.preventDefault()} className="space-y-4" noValidate>
      {openedMode ? <input type="hidden" name="newItemMode" value={openedMode} /> : null}
      {itemId !== undefined ? (
        <>
          {listQuery ? <input type="hidden" name="list" value={listQuery} /> : null}
          <input type="hidden" name="id" value={itemId} />
          <input type="hidden" name="editRevision" value={openedRevision ?? ""} />
        </>
      ) : null}
      {state.stale && state.message && itemId !== undefined ? (
        <EditConflictNotice message={state.message} href={withInventoryList(`/items/${itemId}/edit`, listQuery)} />
      ) : state.message ? (
        <p role="alert" className="warn">
          {state.message}
        </p>
      ) : null}

      <fieldset disabled={pending} className="min-w-0 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="카테고리" name="category" error={e.category} required>
          <select id="category" name="category" className="input" value={v.category ?? ""} onChange={set("category")}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="판매 진행 상태" name="status" error={e.status} hint={hasSaleResult ? "판매 결과를 기록한 물건입니다." : undefined}>
          {hasSaleResult ? <input type="hidden" name="status" value="SOLD" /> : null}
          <select id="status" name="status" className="input" disabled={hasSaleResult} value={hasSaleResult ? "SOLD" : v.status ?? "OWNED"} onChange={set("status")}>
            {ITEM_STATUSES.map((c) => (
              <option key={c} value={c}>
                {ITEM_STATUS_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {isBook ? (
        <div>
          <Field
            label="ISBN"
            name="identifier"
            error={e.identifier}
            hint="책 뒤표지 바코드 아래 10자리 또는 13자리 숫자. 없으면 비워 두세요."
          >
            <div className="flex gap-2">
              {input("identifier", { inputMode: "numeric", placeholder: "예: 9780306406157" })}
              <button
                type="button"
                className="btn shrink-0"
                onClick={runLookup}
                disabled={lookup.kind === "loading" || !(v.identifier ?? "").trim()}
              >
                {lookup.kind === "loading" ? "조회 중…" : "서지정보 조회"}
              </button>
            </div>
          </Field>
          <IsbnScanner onApply={(isbn) => updateField("identifier", isbn)} />
          <div aria-live="polite">
            {lookup.kind === "info" ? <p className="notice mt-2">{lookup.text}</p> : null}
            {lookup.kind === "error" ? <p className="warn mt-2">{lookup.text}</p> : null}
          </div>
        </div>
      ) : (
        <div>
          <Field
            label="모델명"
            name="identifier"
            error={e.identifier}
            hint={
              v.category === "ELECTRONICS"
                ? "A로 시작하는 Apple 모델 번호로 iPhone·iPad·Apple Watch·AirPods의 제품명을 확인할 수 있습니다. 저장 용량·색상·케이스 소재는 직접 적어 주세요."
                : v.category === "CONSOLE"
                  ? "본체에 적힌 모델 번호로 Nintendo Switch·3DS·DS·Wii와 PlayStation 계열의 제품명을 확인할 수 있습니다. PlayStation은 CFI·CUH 뒤 숫자와 끝 글자(A·B 등)까지, 3DS·DSi는 번호 뒤 (KOR) 같은 지역 표시까지 적힌 그대로 적어 주세요."
                  : "기기 뒷면이나 설정에 적힌 모델 번호로 지원 제품의 이름을 확인할 수 있습니다."
            }
          >
            {input("identifier", { placeholder: v.category === "ELECTRONICS" ? "예: A3090" : "예: HAC-001, CFI-1218A" })}
          </Field>
          <div aria-live="polite">
            {deviceModel ? <p className="notice mt-2">{deviceModel.name} · {deviceModel.code}</p> : null}
          </div>
          {deviceModel && (v.identifier !== deviceModel.code || !v.name?.trim()) ? (
            <button
              type="button"
              className="btn mt-2"
              onClick={() => {
                if (!v.name?.trim()) appliedModelName.current = deviceModel.name;
                setV((current) => ({
                  ...current,
                  identifier: deviceModel.code,
                  name: current.name?.trim() ? current.name : deviceModel.name,
                }));
              }}
            >
              모델 정보 적용
            </button>
          ) : null}
        </div>
      )}

      <Field label={isBook ? "제목" : "이름"} name="name" error={e.name} required>
        {input("name")}
      </Field>

      {isBook ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="저자" name="author" error={e.author}>
            {input("author")}
          </Field>
          <Field label="출판사" name="publisher" error={e.publisher}>
            {input("publisher")}
          </Field>
          <Field label="판본" name="edition" error={e.edition} hint="예: 3판, 개정 2판">
            {input("edition")}
          </Field>
        </div>
      ) : null}

      <Field label="상태" name="condition" error={e.condition} required>
        <select
          id="condition"
          name="condition"
          className="input"
          value={v.condition ?? ""}
          onChange={set("condition")}
        >
          <option value="">선택</option>
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {CONDITION_LABEL[c]}
            </option>
          ))}
        </select>
      </Field>

      {isBook ? (
        <fieldset className="rounded-md border border-stone-200 p-3">
          <legend className="px-1 text-sm font-medium">책 상태 세부</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["hasWriting", "필기"],
              ["hasUnderline", "밑줄"],
              ["hasDamage", "파손"],
              ["hasSupplement", "부록"],
            ].map(([name, label]) => (
              <Field key={name} label={label!} name={name!} error={e[name!]}>
                <select
                  id={name}
                  name={name}
                  className="input"
                  value={v[name!] ?? "UNKNOWN"}
                  onChange={set(name!)}
                >
                  {TRI_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <p className="mt-2 text-xs text-stone-600">‘모름’으로 두면 판매글 초안에 해당 내용을 쓰지 않습니다.</p>
        </fieldset>
      ) : null}

      <Field label="하자" name="defects" error={e.defects} hint="없으면 ‘없음’이라고 적어 주세요. 비워 두면 판매글에 쓰지 않습니다.">
        <textarea id="defects" name="defects" rows={2} className="input" value={v.defects ?? ""} onChange={set("defects")} />
      </Field>
      <Field label="구성품" name="components" error={e.components} hint={isBook ? "예: CD, 해설집" : "예: 본체, 충전기, 박스"}>
        <textarea
          id="components"
          name="components"
          rows={2}
          className="input"
          value={v.components ?? ""}
          onChange={set("components")}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="산 가격 (원, 선택)"
          name="purchaseAmount"
          error={e.purchaseAmount}
          hint="적어 두면 실수령액과 견줘 보여 줍니다. 모르면 비워 두고, 거저 얻었으면 0. 판매글에는 들어가지 않습니다."
        >
          <input
            id="purchaseAmount"
            name="purchaseAmount"
            className="input"
            inputMode="numeric"
            value={v.purchaseAmount ?? ""}
            onChange={set("purchaseAmount")}
            placeholder="모르면 비워 두기"
          />
        </Field>
        <Field label="산 날짜 (선택)" name="purchaseDate" error={e.purchaseDate}>
          <input id="purchaseDate" name="purchaseDate" type="date" className="input" value={v.purchaseDate ?? ""} onChange={set("purchaseDate")} />
        </Field>
      </div>
      <Field label="메모" name="memo" error={e.memo} hint="나만 보는 메모. 판매글에는 들어가지 않습니다.">
        <textarea id="memo" name="memo" rows={2} className="input" value={v.memo ?? ""} onChange={set("memo")} />
      </Field>

      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={pending || state.stale}>
          {pending ? "저장 중…" : "저장"}
        </button>
        <Link href={itemId !== undefined ? itemDetailHref(itemId, listQuery) : "/"} className="btn">
          취소
        </Link>
      </div>
      </fieldset>
    </form>
  );
}
