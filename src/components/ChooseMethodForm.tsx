"use client";

import { useActionState, type ReactNode } from "react";
import { chooseMethodAction, type FormState } from "@/app/actions";
import { EditConflictNotice } from "./EditConflictNotice";

export function ChooseMethodForm({ itemId, scenarioId, scenarioRevision, choiceRevision, children }: {
  itemId: number;
  scenarioId: number | null;
  scenarioRevision: string;
  choiceRevision: string;
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(chooseMethodAction, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="scenarioId" value={scenarioId ?? ""} />
      <input type="hidden" name="scenarioRevision" value={scenarioRevision} />
      <input type="hidden" name="choiceRevision" value={choiceRevision} />
      <fieldset disabled={pending || state.stale}>{children}</fieldset>
      {state.stale && state.message ? (
        <EditConflictNotice message={state.message} href={`/items/${itemId}#choose`} />
      ) : state.message ? (
        <p className="warn" role="alert">{state.message}</p>
      ) : null}
    </form>
  );
}
