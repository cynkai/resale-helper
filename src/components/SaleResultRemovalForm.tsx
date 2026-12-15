"use client";

import { useActionState } from "react";
import { deleteSaleResultAction, type FormState } from "@/app/actions";
import { ConfirmSubmit } from "./client-bits";
import { Field } from "./ui";

export function SaleResultRemovalForm({ itemId, expectedResult, listQuery }: { itemId: number; expectedResult: string; listQuery: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteSaleResultAction, {});

  return (
    <form action={action} className="max-w-sm space-y-2">
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="expectedResult" value={expectedResult} />
      <input type="hidden" name="list" value={listQuery} />
      <Field label="삭제 후 물건 상태" name="result-status-after">
        <select id="result-status-after" name="statusAfter" className="input" defaultValue={state.values?.statusAfter ?? "SOLD"}>
          <option value="SOLD">판매 완료 유지</option>
          <option value="OWNED">보유 중으로 되돌리기</option>
          <option value="LISTED">판매 중으로 되돌리기</option>
        </select>
      </Field>
      <ConfirmSubmit
        message="판매 결과 기록을 삭제하고 선택한 상태로 둘까요?"
        className="btn-danger px-2 py-1 text-xs"
        disabled={pending}
      >
        결과 기록 삭제
      </ConfirmSubmit>
      {state.message ? <p role="alert" className="warn">{state.message}</p> : null}
      {state.stale ? (
        <button type="button" className="btn" onClick={() => window.location.reload()}>
          최신 결과 불러오기
        </button>
      ) : null}
    </form>
  );
}
