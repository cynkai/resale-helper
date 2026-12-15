"use client";

import { useActionState, type ReactNode } from "react";
import { chooseMethodAction, setPrimaryScenarioAction, type FormState } from "@/app/actions";
import { EditConflictNotice } from "./EditConflictNotice";

export function ScenarioChoiceForm({ purpose, itemId, scenarioId, scenarioRevision, choiceRevision, children }: {
  purpose: "method" | "primary";
  itemId: number;
  scenarioId: number | null;
  scenarioRevision: string;
  choiceRevision: string;
  children: ReactNode;
}) {
  const primary = purpose === "primary";
  const [state, action, pending] = useActionState<FormState, FormData>(primary ? setPrimaryScenarioAction : chooseMethodAction, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="scenarioId" value={scenarioId ?? ""} />
      <input type="hidden" name="scenarioRevision" value={scenarioRevision} />
      <input type="hidden" name="choiceRevision" value={choiceRevision} />
      <fieldset disabled={pending || state.stale}>{children}</fieldset>
      {state.stale && state.message ? (
        <EditConflictNotice message={state.message} href={primary ? "#net" : "#choose"} />
      ) : state.message ? (
        <p className="warn" role="alert">{state.message}</p>
      ) : null}
    </form>
  );
}
