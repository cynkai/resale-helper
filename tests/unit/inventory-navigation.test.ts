import { expect, it } from "vitest";
import { openDb } from "@/lib/db/client";
import { inventoryListContext, inventoryNavigation } from "@/lib/db/inventory";
import { createItem } from "@/lib/db/repo";
import { validateItemInput } from "@/lib/domain/item-input";

it("기본 목록에서는 수정 순서와 동률 등록 역순을 따르고 직접 링크는 등록 이웃을 유지한다", () => {
  // Given: registration order differs from the default inventory order.
  const { db, sqlite, close } = openDb(":memory:");
  try {
    const add = (name: string, isDemo = false) => {
      const input = validateItemInput({ name, category: "BOOK", condition: "GOOD", status: "OWNED" });
      if (!input.ok) throw new Error("Invalid item fixture");
      return createItem(db, isDemo, input.value);
    };
    const oldest = add("최근 수정한 첫 등록 물건");
    const middle = add("중간 등록 물건");
    const newest = add("마지막 등록 물건");
    const trashed = add("휴지통 물건");
    add("데모 물건", true);
    sqlite.prepare("UPDATE items SET updated_at = ?").run("2026-01-01 00:00:00");
    sqlite.prepare("UPDATE items SET updated_at = ? WHERE id = ?").run("2026-01-02 00:00:00", oldest);
    sqlite.prepare("UPDATE items SET deleted_at = ? WHERE id = ?").run("2026-01-03 00:00:00", trashed);

    // When: opening each item from the default inventory or a direct bookmark.
    const fromList = [oldest, newest, middle, trashed].map(id => inventoryNavigation(db, false, id, "sort=updated"));
    const direct = inventoryNavigation(db, false, middle, undefined);

    // Then: list neighbors follow displayed order, excluding trash/demo and list boundaries.
    expect(fromList.map(({ prev, next, listQuery }) => [prev?.id ?? null, next?.id ?? null, listQuery])).toEqual([
      [null, newest, "sort=updated"],
      [oldest, middle, "sort=updated"],
      [newest, null, "sort=updated"],
      [null, null, "sort=updated"],
    ]);
    expect([direct.prev?.id, direct.next?.id, direct.listQuery]).toEqual([oldest, newest, ""]);
  } finally {
    close();
  }
});

it("기본 정렬 문맥은 유지하되 알 수 없는 값과 중복 문맥은 직접 링크로 처리한다", () => {
  // Given / When: incoming contexts include explicit default order and invalid values.
  const contexts = ["sort=updated&redirect=https%3A%2F%2Fexample.com", undefined, "", "sort=invalid", ["sort=updated", "q=other"]];
  // Then: only the explicit default sort survives canonicalization.
  expect(contexts.map(list => inventoryListContext(list).listQuery)).toEqual(["sort=updated", "", "", "", ""]);
});
