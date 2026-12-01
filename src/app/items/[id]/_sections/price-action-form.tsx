"use client";

import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { bulkPriceAction, type FormState } from "@/app/actions";

type PriceAction = (previous: FormState, data: FormData) => Promise<FormState>;
const PriceActions = createContext<{
  report: (state: FormState) => void;
  submitBulk: (data: FormData) => void;
  bulkPending: boolean;
} | null>(null);

function usePriceActions() {
  const actions = useContext(PriceActions);
  if (!actions) throw new Error("가격 작업은 가격 자료 목록 안에서 사용해야 합니다.");
  return actions;
}

function useReportedAction(action: PriceAction, report: (state: FormState) => void) {
  return useActionState(async (previous: FormState, data: FormData) => {
    const result = await action(previous, data);
    report(result);
    return result;
  }, {});
}

export function PriceActionFeedbackProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<FormState>({});
  const [, submitBulk, bulkPending] = useReportedAction(bulkPriceAction, setState);
  return (
    <PriceActions.Provider value={{ report: setState, submitBulk, bulkPending }}>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`mb-3 text-sm ${state.ok ? "text-stone-700" : "text-red-800"}`}>
          {state.message}
        </p>
      ) : null}
      {children}
    </PriceActions.Provider>
  );
}

export function PriceActionForm({ action, children }: {
  readonly action: PriceAction;
  readonly children: ReactNode;
}) {
  const { report } = usePriceActions();
  const [, submit, pending] = useReportedAction(action, report);
  return (
    <form action={submit} aria-busy={pending}>
      {children}
    </form>
  );
}

export function BulkPriceForm({ children }: { readonly children: ReactNode }) {
  const { submitBulk, bulkPending } = usePriceActions();
  return (
    <form id="bulk-prices" data-testid="bulk-prices" action={submitBulk} aria-busy={bulkPending} className="mt-3">
      <fieldset disabled={bulkPending} aria-label="선택한 가격 자료 작업" className="flex flex-wrap items-center gap-2 text-sm">
        {children}
      </fieldset>
    </form>
  );
}

export function BulkPriceCheckbox({ id, label }: { readonly id: number; readonly label: string }) {
  const { bulkPending } = usePriceActions();
  return <input type="checkbox" form="bulk-prices" name="priceIds" value={id} aria-label={label} disabled={bulkPending} />;
}
