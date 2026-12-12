"use client";

import { useRef, useState } from "react";
import { uploadPhotosAction, uploadPhotosFormAction, type PhotoUploadResult } from "@/app/actions";
import { PHOTO_ACCEPT, PHOTO_ERROR_MESSAGE, PHOTO_MAX_BYTES, PHOTOS_PER_ITEM } from "@/lib/domain/photo";

type Report = PhotoUploadResult & {
  /** 남은 자리보다 많이 골라 보내지 않은 수 */
  overLimit: number;
  /** 서버가 멈춘 뒤 보내지 않은 수 */
  afterStop: number;
};

/**
 * 사진 올리기. 고른 파일을 한 장씩 차례로 보낸다(요청 하나가 서버의 크기 한도를 넘지 않게).
 * 스크립트가 아직 없을 때 누르면 폼이 서버로 여러 장을 한 번에 보낸다.
 */
export function PhotoUploadForm({ itemId, remaining }: { itemId: number; remaining: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [empty, setEmpty] = useState(false);

  async function upload(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy) return;
    const files = Array.from(input.current?.files ?? []);
    setEmpty(files.length === 0);
    if (files.length === 0) return;
    const result: Report = { saved: 0, duplicates: 0, failures: [], overLimit: 0, afterStop: 0 };
    setBusy(true);
    setReport(null);
    try {
      for (const [i, file] of files.entries()) {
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
          result.failures.push({ name: file.name, message: "올리지 못했습니다. 앱이 실행 중인지 확인한 뒤 다시 올려 주세요." });
          continue;
        }
        result.saved += r.saved;
        result.duplicates += r.duplicates;
        result.failures.push(...r.failures);
        if (r.full) {
          // 마지막 자리에 저장됐으면 그 다음부터, 이미 찼으면 지금 파일부터 건너뛴다.
          result.overLimit = files.length - i - r.saved;
          break;
        }
        if (r.stopped) {
          result.stopped = r.stopped;
          result.afterStop = files.length - i - 1;
          break;
        }
      }
    } finally {
      setBusy(false);
      setProgress("");
      setReport(result);
      if (input.current) input.current.value = "";
    }
  }

  const status = (
    <div role="status" className="text-sm" data-testid="photo-upload-status">
      {progress ? <p className="text-stone-700">{progress}</p> : null}
      {empty ? <p className="text-red-800">올릴 사진을 골라 주세요.</p> : null}
      {report ? <UploadReport report={report} /> : null}
    </div>
  );
  if (remaining === 0) {
    return (
      <div className="mt-3 space-y-2">
        <p className="notice">사진은 물건마다 {PHOTOS_PER_ITEM}장까지 둘 수 있습니다. 더 올리려면 다른 사진을 지워 주세요.</p>
        {status}
      </div>
    );
  }
  return (
    <form action={uploadPhotosFormAction} onSubmit={upload} className="mt-3 space-y-2" data-testid="photo-upload">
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
          aria-describedby="photo-files-hint"
          className="block w-full text-sm text-stone-800 file:mr-3 file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-stone-800"
        />
        <p id="photo-files-hint" className="mt-1 text-xs text-stone-600">
          앞으로 {remaining}장 더 올릴 수 있습니다. iPhone의 HEIC 사진은 미리보기·사진 앱에서 JPEG로 내보낸 뒤 올려 주세요.
        </p>
      </div>
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? "올리는 중…" : "사진 올리기"}
      </button>
      {status}
    </form>
  );
}

function UploadReport({ report }: { report: Report }) {
  const { saved, duplicates, failures, stopped, overLimit, afterStop } = report;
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
      {stopped ? (
        <p className="warn">
          {stopped}
          {afterStop > 0 ? ` 그 뒤의 사진 ${afterStop}장은 올리지 않았습니다.` : ""}
        </p>
      ) : null}
      {overLimit > 0 ? (
        <p className="text-stone-700">
          사진은 물건마다 {PHOTOS_PER_ITEM}장까지라 고른 사진 중 {overLimit}장은 올리지 않았습니다.
        </p>
      ) : null}
      {saved === 0 && duplicates === 0 && failures.length === 0 && !stopped && overLimit === 0 ? <p className="text-stone-700">저장한 사진이 없습니다.</p> : null}
    </div>
  );
}
