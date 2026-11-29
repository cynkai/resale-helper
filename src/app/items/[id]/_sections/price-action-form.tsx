"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";

const PriceActionFeedback = createContext<((state: FormState) => void) | null>(null);

export function PriceActionFeedbackProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<FormState>({});
  return (
    <PriceActionFeedback.Provider value={setState}>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`mb-3 text-sm ${state.ok ? "text-stone-700" : "text-red-800"}`}>
          {state.message}
        </p>
      ) : null}
      {children}
    </PriceActionFeedback.Provider>
  );
}

export function PriceActionForm({ action, children, id, className, "data-testid": testId }: {
  readonly action: (previous: FormState, data: FormData) => Promise<FormState>;
  readonly children: ReactNode;
  readonly id?: string;
  readonly className?: string;
  readonly "data-testid"?: string;
}) {
  const report = useContext(PriceActionFeedback);
  const [, submit, pending] = useActionState(async (previous: FormState, data: FormData) => {
    const result = await action(previous, data);
    if (report) report(result);
    return result;
  }, {});
  return (
    <form id={id} action={submit} className={className} data-testid={testId} aria-busy={pending}>
      {children}
    </form>
  );
}
