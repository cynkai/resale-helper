import type { RenderedTemplate } from "@/lib/domain/listing-template";
import { CopyButton } from "./client-bits";

export function RenderedTemplateBody({ rendered, stalePrice, copyLabel }: { rendered: RenderedTemplate; stalePrice: boolean; copyLabel?: string }) {
  const { text, dropped } = rendered;
  const missing = [...new Set(dropped.flatMap((line) => line.missing))];
  return (
    <>
      {text ? (
        <pre className="whitespace-pre-wrap rounded-md border border-stone-300 bg-stone-50 px-3 py-2 font-sans text-sm">{text}</pre>
      ) : (
        <p className="text-sm text-stone-600">채울 수 있는 내용이 없습니다.</p>
      )}
      {dropped.length > 0 ? (
        <p className="warn mt-1">
          {stalePrice && missing.includes("가격") ? "쓸 수 있는 값이 없어 뺀 줄" : "값을 입력하지 않아 뺀 줄"} {dropped.length}개:{" "}
          {missing.map((name) => `{${name}}`).join(", ")}
        </p>
      ) : null}
      {text && copyLabel ? <div className="mt-2"><CopyButton text={text} label={copyLabel} /></div> : null}
    </>
  );
}
