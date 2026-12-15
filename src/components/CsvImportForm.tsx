"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { importCsvAction, importItemsCsvAction, type CsvImportState } from "@/app/actions";
import { MAX_CSV_BYTES, MAX_CSV_ROWS, MAX_ITEM_CSV_ROWS } from "@/lib/domain/csv-records";
import { MAX_SPLIT_BYTES, splitCsvForImport } from "@/lib/domain/csv-split";
import { PriceTarget } from "./PriceTarget";

type Intent = "direct" | "preview" | "confirm";
type DisplayRow = NonNullable<CsvImportState["preview"]>["rows"][number] & { skipped?: boolean };
type CsvPart = { url: string; file: File; count: number };

type Selection = { lines: ReadonlySet<number>; toggle: (line: number) => void; pending: boolean };

function CsvRows({ rows, selection }: { rows: DisplayRow[]; selection?: Selection }) {
  if (rows.length === 0) return null;
  function list(group: DisplayRow[]) {
    return (
      <ul className="divide-y divide-stone-200 text-sm">
        {group.map((row) => (
          <li key={row.line} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 py-1.5">
            {selection && !row.skipped ? (
              <label className="flex cursor-pointer items-start gap-1 text-stone-700">
                <input type="checkbox" name="selectedLine" value={row.line} aria-label={`${row.line}행 가져오기`}
                  aria-describedby={row.previous ? `csv-previous-${row.line}` : undefined}
                  checked={selection.lines.has(row.line)} onChange={() => selection.toggle(row.line)}
                  disabled={selection.pending} className="mt-0.5 size-4 shrink-0 accent-teal-800" />
                {row.line}행
              </label>
            ) : <span className="text-stone-600">{row.line}행</span>}
            <div className="wrap-anywhere">
              <strong className={row.skipped ? "text-amber-900" : undefined}>{row.label}</strong>
              {row.previous && (
                <p id={`csv-previous-${row.line}`} className="font-medium text-amber-900">
                  이미 가져온 행 · 등록 {row.previous.count}건
                  {row.previous.trashed > 0 && ` (휴지통 ${row.previous.trashed}건 포함)`}
                </p>
              )}
              {row.detail ? <p className="text-stone-700">{row.detail}</p> : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {list(rows.slice(0, 20))}
      {rows.length > 20 ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">나머지 {rows.length - 20}개 행 보기</summary>
          {list(rows.slice(20))}
        </details>
      ) : null}
    </>
  );
}

function CsvSelection({ preview, skipped, pending, interactive }: {
  preview: NonNullable<CsvImportState["preview"]>;
  skipped: DisplayRow[];
  pending: boolean;
  interactive: boolean;
}) {
  const [lines, setLines] = useState(() => new Set(preview.selectedLines));
  const fresh = preview.rows.filter(row => !row.previous);
  const repeated = preview.count - fresh.length;
  function toggle(line: number) {
    setLines(current => {
      const next = new Set(current);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  }
  return (
    <>
      {interactive ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status">
            가져올 행 {lines.size}개 · 건너뛸 행 {skipped.length}개
            {lines.size < preview.count && ` · 선택 해제 ${preview.count - lines.size}개`}
          </p>
          {preview.count > 0 && <>
            {fresh.length > 0 && (
              <button type="button" className="btn"
                disabled={pending || (lines.size === fresh.length && fresh.every(row => lines.has(row.line)))}
                onClick={() => setLines(new Set(fresh.map(row => row.line)))}>
                {repeated ? "새 행만 선택" : "전체 선택"}
              </button>
            )}
            <button type="button" className="btn" disabled={pending || !lines.size}
              onClick={() => setLines(new Set())}>전체 해제</button>
          </>}
        </div>
      ) : (
        <p className="text-sm">선택 가능한 행 {preview.count}개 · 건너뛸 행 {skipped.length}개</p>
      )}
      {preview.count > 0 && <p className="text-sm">체크한 행만 가져옵니다. 접힌 목록의 행도 포함됩니다.</p>}
      {repeated > 0 && (
        <p className="warn">이 파일에서 이미 가져온 행이 {repeated}개 있습니다. 같은 가격 자료를 한 번 더 등록하려면 해당 행을 직접 체크하세요.</p>
      )}
      <CsvRows rows={[...preview.rows, ...skipped].sort((a, b) => a.line - b.line)} selection={{ lines, toggle, pending }} />
      {interactive && preview.count > 0 && (repeated > 0 || preview.count + skipped.length > 20) && (
        <p className="text-sm font-medium">
          선택한 행 {lines.size}개
          {repeated > 0 && ` · 이 중 재등록 ${preview.rows.filter(row => row.previous && lines.has(row.line)).length}개`}
        </p>
      )}
      {preview.count > 0 ? (
        <button type="submit" name="intent" value="confirm" className="btn-primary" disabled={pending || (interactive && !lines.size)}>
          {pending ? "가져오는 중…" : "확인 후 가져오기"}
        </button>
      ) : (
        <button type="submit" name="intent" value="preview" className="btn" disabled={pending}>
          {pending ? "미리보는 중…" : "미리보기"}
        </button>
      )}
    </>
  );
}

/** target이 있으면 그 물건의 가격 자료 CSV, 없으면 물건 목록 CSV를 가져온다. */
export function CsvImportForm({ target, children }: {
  target?: { itemId: number; revision: string };
  children?: ReactNode;
}) {
  const importFile = target ? importCsvAction : importItemsCsvAction;
  // 자바스크립트가 준비되기 전에도 기존 가져오기 폼을 제출할 수 있다.
  const [initialState, directAction, directPending] = useActionState<CsvImportState, FormData>(importFile, {});
  const [reply, setReply] = useState<CsvImportState | null>(null);
  const [working, setWorking] = useState<Intent | "split" | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [downloads, setDownloads] = useState<CsvPart[]>([]);
  const [activePart, setActivePart] = useState<CsvPart | null>(null);
  // 저장 표시가 바뀔 때 내려받기 링크까지 해제하지 않도록 파일 목록과 따로 관리한다.
  const [partStatus, setPartStatus] = useState<Record<string, string>>({});
  const tooLarge = fileSize > MAX_CSV_BYTES;
  // 파일을 고른 뒤 같은 화면의 다른 작업으로 물건 정보가 갱신돼도 선택 당시와 대조한다.
  const [selectedRevision, setSelectedRevision] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const partButton = useRef<HTMLButtonElement | null>(null);
  const previewedFile = useRef<File | null>(null);
  const result = reply ?? initialState;
  const pending = working !== null || directPending;
  const skipped = (result.rowErrors ?? []).map((error) => ({
    line: error.line, label: "건너뜀", detail: error.messages.join(" / "), skipped: true,
  }));
  const preview = result.preview;

  useEffect(() => () => {
    for (const { url } of downloads) URL.revokeObjectURL(url);
  }, [downloads]);

  async function splitFile() {
    const file = input.current?.files?.[0];
    if (pending || !file || file.size > MAX_SPLIT_BYTES) return;
    setWorking("split");
    const links: CsvPart[] = [];
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (input.current?.files?.[0] !== file) return;
      const split = splitCsvForImport(bytes, target ? "prices" : "items");
      if ("error" in split) return setReply({ headerError: split.error });
      if (split.parts.length === 1) return setReply({ message: "한 번에 가져올 수 있는 크기입니다. 미리보기로 내용을 확인해 주세요." });
      const stem = file.name.replace(/\.csv$/i, "");
      for (const { bytes, count } of split.parts) {
        const name = `${stem}-part-${String(links.length + 1).padStart(3, "0")}.csv`;
        const part = new File([bytes], name, { type: "text/csv;charset=utf-8" });
        links.push({ url: URL.createObjectURL(part), file: part, count });
      }
      setDownloads(links);
      setReply({ message: `브라우저에서 CSV를 ${links.length}개로 나눴습니다. 아직 등록된 행은 없습니다.` });
    } catch {
      for (const { url } of links) URL.revokeObjectURL(url);
      setReply({ headerError: "파일을 나누지 못했습니다. CSV 파일을 다시 선택해 주세요." });
    } finally {
      setWorking(null);
    }
  }

  useEffect(() => {
    // 사라진 제출 버튼에서 결과로 초점을 옮긴다. 다른 영역으로 이동한 사용자의 초점은 유지한다.
    if (document.activeElement !== document.body && !input.current?.form?.contains(document.activeElement)) return;
    if (reply?.headerError || reply?.message) feedback.current?.focus();
    else if (reply?.preview) heading.current?.focus();
    else partButton.current?.focus();
  }, [reply]);

  async function submit(intent: Intent, part = activePart) {
    const field = input.current;
    if (pending || !field?.form || !field.form.reportValidity()) return;
    const original = field.files?.[0];
    if (!original) return;
    if (part) {
      if (intent === "direct" || !downloads.includes(part) || (preview && activePart !== part)) return;
    } else if (tooLarge || downloads.length) return;
    const file = part?.file ?? original;
    if (intent === "confirm" && (!preview || previewedFile.current !== file)) {
      previewedFile.current = null;
      setReply({ headerError: "선택한 파일을 다시 미리보기 해 주세요." });
      return;
    }
    const data = new FormData(field.form);
    if (part) data.set("file", part.file);
    data.set("intent", intent);
    setActivePart(part);
    setWorking(intent);
    try {
      // 체크한 줄 번호만 보내고, 저장할 값과 중복 여부는 서버가 원본에서 다시 확인한다.
      const next = await importFile({}, data);
      if (field.files?.[0] !== original) return;
      if (intent === "confirm" && next.headerError && !next.preview) {
        setReply({ ...result, message: undefined, headerError: next.headerError });
        return;
      }
      previewedFile.current = next.preview ? file : null;
      setReply(next);
      if (next.imported !== undefined && !next.preview) {
        if (part) {
          setPartStatus(current => ({ ...current, [part.url]: `최근 저장 ${next.imported}행` }));
        } else {
          field.value = "";
          setFileSize(0);
        }
      }
    } catch {
      if (field.files?.[0] !== original) return;
      if (part && intent === "confirm") {
        setPartStatus(current => ({ ...current, [part.url]: "결과 확인 필요" }));
      }
      setReply({ ...(intent === "confirm" && { preview, rowErrors: result.rowErrors }), headerError: intent === "preview"
        ? "미리보기를 불러올 수 없습니다. 다시 시도해 주세요."
        : "가져오기 결과를 확인할 수 없습니다. 목록을 확인한 뒤 다시 시도해 주세요." });
    } finally {
      setWorking(null);
    }
  }

  const form = (
    <form action={directAction} onSubmit={(e) => {
      e.preventDefault();
      const intent = e.nativeEvent.submitter?.getAttribute("value");
      if (intent === "preview" || intent === "confirm") void submit(intent);
      else if (!preview) void submit("direct");
    }} className="space-y-2">
      {target && (
        <>
          <input type="hidden" name="itemId" value={target.itemId} />
          <input type="hidden" name="targetRevision" value={preview?.priceTarget?.revision ?? selectedRevision ?? target.revision} />
        </>
      )}
      <label htmlFor="csv-file" className="block text-sm font-medium">CSV 파일</label>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={input} id="csv-file" type="file" name={downloads.length ? undefined : "file"} accept=".csv,text/csv" className="max-w-full text-sm" required disabled={pending} onChange={(event) => {
          previewedFile.current = null;
          setDownloads([]);
          partButton.current = null;
          setActivePart(null);
          setPartStatus({});
          setFileSize(event.target.files?.[0]?.size ?? 0);
          setSelectedRevision(target?.revision);
          setReply({});
        }} />
        {!preview && !tooLarge && !downloads.length ? (
          <>
            <button type="submit" className="btn" disabled={pending}>
              {working === "direct" || directPending ? "가져오는 중…" : "가져오기"}
            </button>
            <button type="submit" name="intent" value="preview" className="btn" disabled={pending}>
              {working === "preview" ? "미리보는 중…" : "미리보기"}
            </button>
          </>
        ) : null}
        {fileSize > 0 && fileSize <= MAX_SPLIT_BYTES && !downloads.length && !preview ? (
          <button type="button" className="btn" disabled={pending} onClick={splitFile}>
            {working === "split" ? "나누는 중…" : "CSV 나누기"}
          </button>
        ) : null}
      </div>
      {tooLarge && !downloads.length && (
        <p className="warn" role="alert">
          한 번에 1MB까지 가져올 수 있습니다. {fileSize > MAX_SPLIT_BYTES
            ? "10MB를 넘는 파일은 먼저 더 작게 나눠 주세요."
            : "‘CSV 나누기’를 누르면 이 브라우저에서 가져올 수 있는 크기로 나눕니다."}
        </p>
      )}
      <div ref={feedback} tabIndex={-1}>
        {activePart && !preview && !pending && <p className="wrap-anywhere text-sm font-medium">{activePart.file.name}</p>}
        {result.headerError ? <p role="alert" className="warn">{result.headerError}</p> : null}
        <div role="status" className="text-sm">
          {result.message ? <p className="notice">{result.message}</p> : null}
        </div>
      </div>
      {downloads.length > 0 && (
        <section aria-label="나눈 CSV" className="space-y-2 rounded-md border border-stone-200 p-3 text-sm">
          <p>각 파일은 {target ? MAX_CSV_ROWS : MAX_ITEM_CSV_ROWS}행, 1MB 이하입니다. 미리보기를 누르면 해당 파일만 전송합니다. 저장할 행을 체크하고 ‘확인 후 가져오기’를 누르세요.</p>
          <p>파일 이름을 누르면 내려받습니다. 새 파일을 선택하거나 화면을 떠나면 목록과 최근 저장 표시가 사라집니다.</p>
          <ol className="space-y-1">
            {downloads.map((part, index) => (
              <li key={part.url} className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn" aria-label={`${index + 1}번 파일 미리보기`}
                  disabled={pending || !!preview} onClick={(event) => {
                    partButton.current = event.currentTarget;
                    void submit("preview", part);
                  }}>
                  {working === "preview" && part === activePart ? "미리보는 중…" : "미리보기"}
                </button>
                {partStatus[part.url] && <span className="font-medium">{partStatus[part.url]}</span>}
                <span className="wrap-anywhere"><a href={part.url} download={part.file.name} className="underline">{part.file.name}</a> · {part.count}행</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {preview ? (
        <section aria-label="CSV 미리보기" className="space-y-2 rounded-md border border-stone-200 p-3">
          <h3 ref={heading} tabIndex={-1} className="wrap-anywhere font-medium">CSV 미리보기{activePart && ` · ${activePart.file.name}`}</h3>
          {activePart && (
            <button type="button" className="btn" disabled={pending} onClick={() => {
              previewedFile.current = null;
              setActivePart(null);
              setReply({});
            }}>미리보기 닫기</button>
          )}
          {preview.priceTarget && <PriceTarget key={preview.priceTarget.revision} item={preview.priceTarget} expanded />}
          <input type="hidden" name="fingerprint" value={preview.fingerprint} />
          <noscript>파일을 다시 선택한 뒤 아래에서 가져올 내용을 확인해 주세요.</noscript>
          <CsvSelection key={preview.fingerprint} preview={preview} skipped={skipped} pending={pending} interactive={reply !== null} />
        </section>
      ) : <CsvRows rows={skipped} />}
    </form>
  );

  if (!target) return form;
  return (
    <details open={Boolean(initialState.message || initialState.headerError || initialState.preview)} className="mt-5 rounded-md border border-stone-200 p-3 text-sm">
      <summary className="cursor-pointer font-medium">CSV로 한꺼번에 가져오기</summary>
      <div className="mt-3 space-y-3">
        {children}
        {form}
      </div>
    </details>
  );
}
