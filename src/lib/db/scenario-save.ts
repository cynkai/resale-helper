import { basisOptionIssue, basisRevision } from "@/lib/domain/scenario";
import type { SaleMethod } from "@/lib/domain/types";
import type { Db } from "./client";
import { getItem, getPrice, listScenarios, scenarioEditRevision, scenarioRemovalRevision, updateScenario, upsertScenario, type ScenarioInput } from "./repo";

type Target = { itemId: number; isDemo: boolean; method: SaleMethod; scenarioId: number | null; expectedRevision: string };
type BasisSelection = ({ kind: "manual" } | { kind: "record"; id: number | null; revision: string }) & { confirmed: boolean };
type Draft = Omit<ScenarioInput, "basisPriceRecordId" | "basisPriceType"> & { channel: string; basis: BasisSelection };
type SaveResult = { ok: true; id: number; revision: string; removalRevision: string } | { ok: false; message: string; field?: "channel" | "basisPriceRecordId"; refresh?: boolean; stale?: boolean };

function basisError(message: string): SaveResult {
  return { ok: false, field: "basisPriceRecordId", message, refresh: true };
}

/** 대상과 기준 자료는 계산을 저장하는 트랜잭션 안에서 다시 확인한다. */
export function saveScenarioWithBasis(db: Db, target: Target, draft: Draft, today: string): SaveResult {
  const { itemId, isDemo, method, scenarioId } = target;
  const { channel, basis, ...costs } = draft;
  return db.transaction((tx): SaveResult => {
    if (!getItem(tx, isDemo, itemId)) {
      return { ok: false, message: "물건을 찾을 수 없습니다. 휴지통이나 현재 사용 모드를 확인해 주세요." };
    }
    const existing = listScenarios(tx, itemId).filter((scenario) => scenario.method === method);
    const editing = existing.find((scenario) => scenario.id === scenarioId);
    if (scenarioId !== null && (!editing || scenarioEditRevision(editing) !== target.expectedRevision)) {
      return { ok: false, stale: true, message: "다른 화면에서 계산이 바뀌었습니다. 입력한 내용은 이 화면에 남아 있습니다. 최신 계산을 확인해 주세요." };
    }
    if (existing.some((scenario) => scenario.channel === channel && scenario.id !== editing?.id)) {
      return {
        ok: false,
        field: "channel",
        message: channel === ""
          ? "이름 없는 계산이 이미 있습니다. 판매처 이름을 적어 구분해 주세요."
          : "같은 이름의 계산이 이미 있습니다. 이름을 다르게 적거나 그 계산을 고쳐 주세요.",
      };
    }

    let input: ScenarioInput = { ...costs, basisPriceRecordId: null, basisPriceType: null };
    if (basis.kind === "record") {
      const record = basis.id === null ? undefined : getPrice(tx, itemId, basis.id);
      if (!record) return basisError("선택한 가격 자료를 찾을 수 없습니다. 다른 기준을 골라 주세요.");
      const issue = basisOptionIssue(method, record, today);
      if (issue === "BASIS_WRONG_METHOD") return basisError("판매 방식에 맞는 가격 유형을 다시 선택해 주세요.");
      if (issue === "BASIS_NOT_KRW") return basisError("원화 자료만 기준 금액으로 쓸 수 있습니다.");
      if (issue === "BASIS_EXPIRED") {
        return basisError("유효기간이 지난 견적은 기준 금액으로 쓸 수 없습니다. 새 견적을 받거나 예상 금액을 직접 입력해 주세요.");
      }
      if (basis.revision !== basisRevision(record.priceType, record.amountMinor)) {
        return basisError("기준 자료의 금액이나 유형이 바뀌었습니다. 최신 기준 금액을 적용하거나 다른 기준을 골라 주세요.");
      }
      if (editing && !basis.confirmed && (
        editing.basisPriceRecordId !== record.id || editing.basisPriceType !== record.priceType || editing.saleAmount !== record.amountMinor
      )) {
        return basisError("저장된 계산의 기준이 다른 화면에서 바뀌었습니다. 화면을 새로 고치거나 다른 기준을 골라 주세요.");
      }
      input = { ...costs, saleAmount: record.amountMinor, basisPriceRecordId: record.id, basisPriceType: record.priceType };
    } else if (editing && (editing.basisPriceRecordId !== null || editing.basisPriceType !== null) && !basis.confirmed) {
      return basisError("이전 기준 자료를 대신할 자료를 고르거나 예상 금액을 직접 입력해 주세요.");
    }

    let id: number;
    if (editing) {
      id = editing.id;
      updateScenario(tx, itemId, id, channel, input);
    } else {
      id = upsertScenario(tx, itemId, method, input, channel);
    }
    const saved = { ...input, id, channel, isPrimary: editing?.isPrimary ?? false };
    return { ok: true, id, revision: scenarioEditRevision(saved), removalRevision: scenarioRemovalRevision(saved) };
  }, { behavior: "immediate" });
}
