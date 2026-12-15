import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import {
  getImportSettings, getTimeValuePerHour, setImportExtensionId, setImportTokenHash, setTimeValuePerHour,
} from "@/lib/db/repo";

const first = "a".repeat(32);
const second = "b".repeat(32);
let connection: ReturnType<typeof openDb>;

beforeEach(() => { connection = openDb(":memory:"); });
afterEach(() => connection.close());

it("처음 등록한 확장 ID를 빈 설정에서 출발한 다른 탭이 바꾸거나 지울 수 없다", () => {
  const { db } = connection;
  expect(setImportExtensionId(db, first, null)).toEqual({ saved: true, current: first });
  expect(setImportExtensionId(db, second, null)).toEqual({ saved: false, current: first });
  expect(setImportExtensionId(db, null, null)).toEqual({ saved: false, current: first });
  expect(getImportSettings(db).extensionId).toBe(first);
});

it("허용을 해제하면 오래된 탭에서 다시 허용할 수 없고 최신 상태를 확인한 뒤에는 변경할 수 있다", () => {
  const { db } = connection;
  setImportExtensionId(db, first, null);
  expect(setImportExtensionId(db, null, first)).toEqual({ saved: true, current: null });
  expect(setImportExtensionId(db, first, first)).toEqual({ saved: false, current: null });
  expect(getImportSettings(db).extensionId).toBeNull();
  expect(setImportExtensionId(db, second, null)).toEqual({ saved: true, current: second });
  expect(setImportExtensionId(db, null, first)).toEqual({ saved: false, current: second });
  expect(setImportExtensionId(db, second, second)).toEqual({ saved: true, current: second });
  expect(getImportSettings(db).extensionId).toBe(second);
});

it("같은 설정 행의 토큰과 시간당 가치는 확장 ID 확인 및 변경과 독립적이다", () => {
  const { db } = connection;
  setImportExtensionId(db, first, null);
  setImportTokenHash(db, "test-hash");
  setTimeValuePerHour(db, false, 12000);
  const before = getImportSettings(db);
  expect(setImportExtensionId(db, second, first)).toEqual({ saved: true, current: second });
  expect(getImportSettings(db)).toEqual({ ...before, extensionId: second });
  expect(getTimeValuePerHour(db, false)).toBe(12000);
});
