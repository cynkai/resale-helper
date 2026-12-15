"use client";

import { useActionState, useRef, useState } from "react";
import { uploadPhotosAction, uploadPhotosFormAction, type PhotoUploadResult } from "@/app/actions";
import { PHOTO_ACCEPT, PHOTO_ERROR_MESSAGE, PHOTO_MAX_BYTES, PHOTOS_PER_ITEM } from "@/lib/domain/photo";

type Report = PhotoUploadResult & {
  /** 저장 응답을 받지 못해 다시 확인할 파일과 선택 목록에서의 위치 */
  interrupted?: { file: File; index: number };
};

/**
 * 사진 올리기. 고른 파일을 한 장씩 차례로 보낸다(요청 하나가 서버의 크기 한도를 넘지 않게).
 * 스크립트가 아직 없을 때 누르면 폼이 서버로 여러 장을 한 번에 보낸다.
 */
export function PhotoUploadForm({ itemId, remaining }: { itemId: number; remaining: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [nativeReport, formAction, pending] = useActionState<PhotoUploadResult | null, FormData>(uploadPhotosFormAction, null);
  const [uploading, setUploading] = useState(false);
  const busy = pending || uploading;
  const [progress, setProgress] = useState("");
  // 파일을 새로 고른 뒤에는 이전 기본 폼의 결과가 다시 나타나지 않게 한다.
  const [localReport, setReport] = useState<Report | null>();
  const report: Report | null = localReport === undefined ? nativeReport : localReport;
  const [empty, setEmpty] = useState(false);

  async function upload(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy) return;
    const files = Array.from(input.current?.files ?? []);
    setEmpty(files.length === 0);
    if (files.length === 0) {
      setReport(null);
      return;
    }
    const previous = report?.interrupted && files[report.interrupted.index] === report.interrupted.file ? report : null;
    const result: Report = {
      saved: previous?.saved ?? 0,
      duplicates: previous?.duplicates ?? 0,
      failures: [...(previous?.failures ?? [])],
      overLimit: 0,
      afterStop: 0,
    };
    setUploading(true);
    setReport(null);
    try {
      for (const [i, file] of files.entries()) {
        if (i < (previous?.interrupted?.index ?? 0)) continue;
        if (file.size > PHOTO_MAX_BYTES) {
          result.failures.push({ name: file.name, message: PHOTO_ERROR_MESSAGE.TOO_LARGE });
          continue;
        }
        setProgress(`${files.length}장 중 ${i + 1}번째 사진을 올리는 중…`);
        const fd = new FormData();
        fd.set("itemId", String(itemId));
        fd.set("photo", file);
        let r: PhotoUploadResult;
        try {
          r = await uploadPhotosAction(fd);
        } catch {
          // 응답만 유실됐을 수 있다. 다음 사진을 먼저 저장하면 대표 사진과 선택 순서가 바뀐다.
          result.interrupted = { file, index: i };
          result.afterStop = files.length - i - 1;
          break;
        }
        result.saved += r.saved;
        result.duplicates += r.duplicates;
        result.failures.push(...r.failures);
        if (r.full) {
          result.overLimit = r.overLimit + files.length - i - 1;
          break;
        }
        if (r.stopped) {
          result.stopped = r.stopped;
          result.afterStop = files.length - i - 1;
          break;
        }
      }
    } finally {
      setUploading(false);
      setProgress("");
      setReport(result);
      if (!result.interrupted && input.current) input.current.value = "";
    }
  }

  const status = (
    <div role="status" className="text-sm" data-testid="photo-upload-status">
      {progress ? <p className="text-stone-700">{progress}</p> : null}
      {empty ? <p className="text-red-800">올릴 사진을 골라 주세요.</p> : null}
      {report ? <UploadReport report={report} /> : null}
    </div>
  );
  if (remaining === 0 && !busy && !report?.interrupted) {
    return (
      <div className="mt-3 space-y-2">
        <p className="notice">사진은 물건마다 {PHOTOS_PER_ITEM}장까지 둘 수 있습니다. 더 올리려면 다른 사진을 지워 주세요.</p>
        {status}
      </div>
    );
  }
  return (
    <form action={formAction} onSubmit={upload} className="mt-3 space-y-2" data-testid="photo-upload">
      <input type="hidden" name="itemId" value={itemId} />
      <div>
        <label htmlFor="photo-files" className="mb-1 block text-sm font-medium text-stone-800">
          사진 고르기 <span className="font-normal text-stone-600">(JPEG·PNG·WebP, 장당 20MB 이하, 여러 장 가능)</span>
        </label>
        <input
          ref={input}
          id="photo-files"
          name="photo"
          type="file"
          accept={PHOTO_ACCEPT}
          multiple
          disabled={busy}
          onChange={() => { setEmpty(false); setReport(null); }}
          aria-describedby="photo-files-hint"
          className="block w-full text-sm text-stone-800 file:mr-3 file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-stone-800"
        />
        <p id="photo-files-hint" className="mt-1 text-xs text-stone-600">
          앞으로 {remaining}장 더 올릴 수 있습니다. iPhone의 HEIC 사진은 미리보기·사진 앱에서 JPEG로 내보낸 뒤 올려 주세요.
          {" "}자바스크립트가 꺼져 있거나 아직 로딩 중이면 한 번에 합계 20MB 이하로 나눠 올려 주세요.
        </p>
      </div>
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? "올리는 중…" : report?.interrupted ? "이어서 올리기" : "사진 올리기"}
      </button>
      {status}
    </form>
  );
}

function UploadReport({ report }: { report: Report }) {
  const { saved, duplicates, failures, stopped, overLimit, afterStop, interrupted } = report;
  return (
    <div className="space-y-1">
      {saved > 0 ? <p className="text-teal-900">사진 {saved}장을 저장했습니다.</p> : null}
      {duplicates > 0 ? <p className="text-stone-700">이 물건에 이미 있는 사진 {duplicates}장은 건너뛰었습니다.</p> : null}
      {failures.length > 0 ? (
        <div className="warn">
          <p>저장하지 못한 사진 {failures.length}장:</p>
          <ul className="mt-1 list-disc pl-5">
            {failures.map((f, i) => (
              <li key={i} className="wrap-anywhere">
                {f.name} — {f.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {interrupted || stopped ? (
        <p className="warn wrap-anywhere">
          {interrupted
            ? `${interrupted.index + 1}번째 사진(${interrupted.file.name})의 저장 여부를 확인할 수 없어 업로드를 멈췄습니다.`
            : stopped}
          {afterStop > 0 ? ` 그 뒤의 사진 ${afterStop}장은 올리지 않았습니다.` : ""}
          {interrupted && " ‘이어서 올리기’를 누르면 이 사진부터 재시도합니다. 이미 저장된 사진은 건너뜁니다."}
        </p>
      ) : null}
      {overLimit > 0 ? (
        <p className="text-stone-700">
          사진은 물건마다 {PHOTOS_PER_ITEM}장까지라 고른 사진 중 {overLimit}장은 올리지 않았습니다.
        </p>
      ) : null}
      {saved === 0 && duplicates === 0 && failures.length === 0 && !stopped && !interrupted && overLimit === 0 ? <p className="text-stone-700">저장한 사진이 없습니다.</p> : null}
    </div>
  );
}
