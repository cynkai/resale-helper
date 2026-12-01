import { expect, test } from "@playwright/test";

for (const library of [
  { path: "/templates", kind: "template", name: "템플릿 이름", field: "본문", original: "원래 본문", newer: "먼저 저장한 본문", save: "템플릿 저장", remove: "템플릿 지우기" },
  { path: "/presets", kind: "preset", name: "묶음 이름", field: "내가 내는 배송비", original: "0", newer: "3500", save: "묶음 저장", remove: "묶음 지우기" },
]) {
  test(`${library.kind}의 오래된 수정과 삭제는 먼저 저장한 값을 보호한다`, async ({ page, context }) => {
    await page.goto(library.path);
    const create = page.locator("#new form");
    await create.getByLabel(library.name).fill(`${library.kind} 동시 수정`);
    await create.getByLabel(library.field).fill(library.original);
    await create.getByRole("button").click();
    await expect(create.getByLabel(library.name)).toBeEmpty();
    const row = page.getByTestId(new RegExp(`^${library.kind}-\\d+$`)).last();
    const rowId = await row.getAttribute("data-testid");
    if (!rowId) throw new Error("생성된 행 없음");
    const old = await context.newPage();
    const deleting = await context.newPage();
    await old.goto(library.path);
    await deleting.goto(library.path);
    await deleting.getByTestId(rowId).getByLabel(library.name).fill("삭제 전 검토 중인 초안");
    const stale = old.getByTestId(rowId);
    await stale.getByLabel(library.name).fill("나중 탭의 이름 초안");
    await row.getByLabel(library.field).fill(library.newer);
    await row.getByRole("button", { name: library.save, exact: true }).click();
    await expect(row.getByRole("status").first()).toHaveText("저장했습니다.");
    await row.getByLabel(library.name).fill("연속 저장한 이름");
    await row.getByRole("button", { name: library.save, exact: true }).click();
    await expect(row.getByRole("status").first()).toHaveText("저장했습니다.");
    await stale.getByRole("button", { name: library.save, exact: true }).click();
    await expect(stale.getByRole("alert")).toContainText("다른 화면");
    await expect(stale.getByLabel(library.name)).toHaveValue("나중 탭의 이름 초안");
    const [latest] = await Promise.all([context.waitForEvent("page"), stale.getByRole("link", { name: "최신 내용을 새 탭에서 보기" }).click()]);
    await expect(latest.getByTestId(rowId).getByLabel(library.field)).toHaveValue(library.newer);
    await expect(latest.getByTestId(rowId).getByLabel(library.name)).toHaveValue("연속 저장한 이름");
    // Saving another row revalidates the page while this row still shows its earlier values.
    const unrelated = deleting.locator("#new form");
    await unrelated.getByLabel(library.name).fill("다른 행 등록");
    await unrelated.getByLabel(library.field).fill(library.original);
    await unrelated.getByRole("button").click();
    await expect(unrelated.getByLabel(library.name)).toBeEmpty();
    await expect(deleting.getByTestId(rowId).getByLabel(library.name)).toHaveValue("삭제 전 검토 중인 초안");
    deleting.once("dialog", dialog => dialog.accept());
    await deleting.getByTestId(rowId).getByRole("button", { name: library.remove, exact: true }).click();
    await expect(deleting.getByTestId(rowId).getByRole("alert")).toContainText("다른 화면");
    await latest.reload();
    await expect(latest.getByTestId(rowId).getByLabel(library.field)).toHaveValue(library.newer);
    await latest.getByTestId(rowId).getByLabel(library.name).fill("마지막으로 수정한 이름");
    await latest.getByTestId(rowId).getByRole("button", { name: library.save, exact: true }).click();
    await expect(latest.getByTestId(rowId).getByRole("status").first()).toHaveText("저장했습니다.");
    latest.once("dialog", dialog => dialog.accept());
    await latest.getByTestId(rowId).getByRole("button", { name: library.remove, exact: true }).click();
    await expect(latest.getByTestId(rowId)).toHaveCount(0);
  });
}
