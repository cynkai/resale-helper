"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { checkListingCopyAction } from "@/app/items/listing-copy-action";
import type { ListingCopyCheck } from "@/lib/db/listing-copy";
import type { ListingCopyTarget } from "@/lib/domain/listing";

type CopyRequest = { itemId: number; target: ListingCopyTarget; text: string };
const CopyContext = createContext<{ checking: boolean; copy: (request: CopyRequest) => Promise<void> } | null>(null);

function writeWhileActive(check: Promise<ListingCopyCheck>): Promise<boolean> | undefined {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    // Safari에서는 클릭 안에서 쓰기를 시작해야 한다. 검사에 통과해야만 클립보드에 넘길 내용이 생긴다.
    const data = check.then((result) => {
      if (result.kind !== "current") throw new Error("판매글이 바뀌었습니다.");
      return new Blob([result.text], { type: "text/plain" });
    });
    // ClipboardItem이 Promise를 지원하지 않으면 검사 후 writeText로 다시 시도한다.
    void data.catch(() => {});
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": data })]).then(() => true, () => false);
  } catch {
    return;
  }
}

export function ListingCopyArea({ children }: { children: ReactNode }) {
  const router = useRouter();
  const busy = useRef(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  async function copy({ itemId, target, text }: CopyRequest) {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setFeedback(null);
    try {
      const check = checkListingCopyAction(itemId, target, text);
      const activeWrite = writeWhileActive(check);
      const result = await check;
      if (result.kind !== "current") {
        const message = result.kind === "changed"
          ? "판매글 내용이 바뀌었습니다. 새로 표시된 내용을 확인한 뒤 다시 복사해 주세요."
          : "복사할 내용이 없어졌습니다. 새로 표시된 내용을 확인해 주세요.";
        setFeedback({ text: message, error: true });
        router.refresh();
        return;
      }
      try {
        if (!(await activeWrite)) await navigator.clipboard.writeText(result.text);
        setFeedback({ text: "복사했습니다", error: false });
      } catch {
        setFeedback({ text: "복사하지 못했습니다. 글을 직접 선택해 복사해 주세요.", error: true });
      }
    } catch {
      setFeedback({ text: "복사할 내용을 확인하지 못했습니다. 다시 시도해 주세요.", error: true });
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }

  return (
    <CopyContext.Provider value={{ checking, copy }}>
      <div className="mt-3 space-y-3">
        <p
          role="status"
          data-testid="listing-copy-feedback"
          className={feedback ? `sticky top-2 z-10 ${feedback.error ? "warn" : "notice"}` : "sr-only"}
        >
          {feedback?.text}
        </p>
        {children}
      </div>
    </CopyContext.Provider>
  );
}

export function ListingCopyButton({ label, ...request }: CopyRequest & { label: string }) {
  const context = useContext(CopyContext);
  if (!context) throw new Error("판매글 복사 영역이 필요합니다.");
  return (
    <button type="button" className="btn" disabled={context.checking} onClick={() => void context.copy(request)}>
      {label}
    </button>
  );
}
