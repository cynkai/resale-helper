"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteOfferAction, setOfferStatusAction } from "@/app/actions";
import { OFFER_STATUSES, OFFER_STATUS_LABEL, type OfferStatus } from "@/lib/domain/offer";
import { ConfirmSubmit } from "./client-bits";

type OfferActionProps = {
  readonly itemId: number;
  readonly offerId: number;
  readonly status: OfferStatus;
};

export function OfferActions(props: OfferActionProps) {
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const [refreshing, startRefresh] = useTransition();
  return <OfferActionForms key={revision} {...props} refreshing={refreshing} onRefresh={() => {
    startRefresh(() => {
      router.refresh();
      setRevision((value) => value + 1);
    });
  }} />;
}

function OfferActionForms({ itemId, offerId, status, refreshing, onRefresh }: OfferActionProps & {
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const [changeState, changeAction, changing] = useActionState(setOfferStatusAction, {});
  const [deleteState, deleteAction, deleting] = useActionState(deleteOfferAction, {});
  const stale = changeState.stale || deleteState.stale;
  const disabled = changing || deleting || refreshing || stale;
  const message = changeState.message ?? deleteState.message;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={changeAction} className="flex flex-wrap gap-2">
          <input type="hidden" name="itemId" value={itemId} />
          <input type="hidden" name="offerId" value={offerId} />
          <input type="hidden" name="expectedStatus" value={status} />
          {OFFER_STATUSES.filter((value) => value !== status).map((value) => (
            <button key={value} type="submit" name="status" value={value} className="btn px-2 py-0.5 text-xs" disabled={disabled}>
              {value === "OPEN" ? "답하지 않음으로 되돌리기" : `${OFFER_STATUS_LABEL[value]}으로 표시`}
            </button>
          ))}
        </form>
        <form action={deleteAction}>
          <input type="hidden" name="itemId" value={itemId} />
          <input type="hidden" name="offerId" value={offerId} />
          <input type="hidden" name="expectedStatus" value={status} />
          <ConfirmSubmit message="이 제안 기록을 지울까요?" className="btn-danger px-2 py-0.5 text-xs" disabled={disabled}>
            지우기
          </ConfirmSubmit>
        </form>
      </div>
      {message ? <p role="alert" className="warn">{message}</p> : null}
      {stale ? (
        <button type="button" className="btn" onClick={onRefresh} disabled={refreshing}>
          최신 제안 불러오기
        </button>
      ) : null}
    </div>
  );
}
