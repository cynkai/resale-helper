"use client";

import { useActionState } from "react";
import { movePhotoToPositionAction } from "@/app/actions";

export function PhotoPositionForm({ itemId, photoId, position, order }: {
  itemId: number;
  photoId: number;
  position: number;
  order: number[];
}) {
  const [message, action, pending] = useActionState(movePhotoToPositionAction, "");
  const orderKey = order.join(",");
  return (
    <form action={action} className="mt-2 text-xs">
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="photoId" value={photoId} />
      <input type="hidden" name="order" value={orderKey} />
      <label>
        새 순서{" "}
        <select key={orderKey} name="position" defaultValue={position} disabled={pending} className="rounded border border-stone-300 p-1">
          {order.map((id, i) => <option key={id} value={i + 1}>{i + 1}번째</option>)}
        </select>
      </label>{" "}
      <button type="submit" className="btn px-2 py-0.5 text-xs" disabled={pending}>순서 적용</button>
      {message ? <p role="status" className="mt-1">{message}</p> : null}
    </form>
  );
}
