"use client";

import { useState } from "react";
import { saleForTargetNet, type DirectCosts } from "@/lib/domain/break-even";
import { formatMoney, parseAmount } from "@/lib/domain/money";
import { COST_LABEL } from "@/lib/domain/net";
import { Field } from "./ui";

type ChannelCosts = { id: number; channel: string } & DirectCosts;

export function TargetNetCalculator({ channels }: { channels: ChannelCosts[] }) {
  const [raw, setRaw] = useState("");
  const target = raw.trim() ? parseAmount(raw, "KRW") : null;
  const error = target && !target.ok ? target.error : undefined;

  return (
    <details data-testid="target-net" className="mt-4 rounded-md border border-stone-200 p-3">
      <summary className="cursor-pointer text-sm font-medium">목표 실수령액으로 판매금액 계산</summary>
      <div className="mt-3 space-y-3">
        <Field label="목표 실수령액 (원)" name="target-net-amount" error={error}
          hint="남기고 싶은 금액을 입력하면 각 개인 판매처에 저장한 비용으로 최소 판매금액을 계산합니다.">
          <input id="target-net-amount" inputMode="numeric" className="input max-w-xs" value={raw}
            placeholder="예: 20,000" onChange={(e) => setRaw(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "target-net-amount-hint target-net-amount-error" : "target-net-amount-hint"} />
        </Field>
        <div aria-live="polite">
          {target?.ok ? (
            <ul aria-label="개인 판매처별 최소 판매금액" className="divide-y divide-stone-200 text-sm">
              {channels.map((sc) => {
                const result = saleForTargetNet(sc, target.minor);
                return (
                  <li key={sc.id} data-testid={`target-net-${sc.id}`} className="space-y-1 py-2">
                    <h4 className="font-medium">{sc.channel || "이름 없는 계산"}</h4>
                    {result.ok ? (
                      <>
                        <p>최소 판매금액 <strong>{formatMoney(result.saleAmount)}</strong></p>
                        <p className="text-stone-700">수수료 {formatMoney(result.fee)} · 실수령액 {formatMoney(result.net)}</p>
                      </>
                    ) : result.reason === "DIRECT_COST_UNKNOWN" ? (
                      <p className="text-amber-900">입력할 비용 · {result.missing.map((cost) => COST_LABEL[cost]).join(", ")}</p>
                    ) : (
                      <p className="text-stone-700">입력 가능한 판매금액 범위에서 목표에 도달할 수 없습니다.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
    </details>
  );
}
