import { expect, test, type Page } from "@playwright/test";

const first = "a".repeat(32);
const second = "b".repeat(32);
const form = (page: Page) => page.locator("#import-extension form");
const field = (page: Page) => page.locator("#extensionId");

async function setExtension(page: Page, value: string) {
  await page.goto("/settings");
  const previous = await field(page).inputValue();
  await field(page).fill(value);
  await form(page).getByRole("button", { name: "확장 ID 저장" }).click();
  await expect(form(page).getByRole("status")).toContainText(value ? "저장했습니다." : "확장 ID를 지웠습니다.");
  return previous;
}

test("두 탭에서 처음 등록한 확장 ID가 충돌하면 최신 설정을 확인한 뒤에만 초안을 저장한다", async ({ page, context }) => {
  const other = await context.newPage();
  const previous = await setExtension(other, "");
  try {
    await page.goto("/settings");
    await field(page).fill(first);
    await setExtension(other, second);
    await form(page).getByRole("button", { name: "확장 ID 저장" }).click();
    const status = form(page).getByRole("status");
    await expect(status).toContainText(second);
    await expect(field(page)).toHaveValue(first);
    await other.reload();
    await expect(field(other)).toHaveValue(second);

    // 확인하는 사이에 다른 탭에서 허용을 해제했다면 다시 확인한다.
    await setExtension(other, "");
    const retry = form(page).getByRole("button", { name: "현재 값 확인 후 다시 저장" });
    await retry.click();
    await expect(status).toContainText("현재 허용한 확장이 없습니다.");
    await expect(field(page)).toHaveValue(first);
    await other.reload();
    await expect(field(other)).toHaveValue("");
    await retry.click();
    await expect(status).toHaveText("저장했습니다.");
    await other.reload();
    await expect(field(other)).toHaveValue(first);

    await field(page).fill("");
    await form(page).getByRole("button", { name: "확장 ID 저장" }).click();
    await expect(status).toContainText("확장 ID를 지웠습니다.");
    await other.reload();
    await expect(field(other)).toHaveValue("");
  } finally {
    await setExtension(other, previous);
  }
});

test("기본 폼에서 확장 ID 오류를 고친 뒤 비워도 다른 탭이 등록한 ID를 바로 지우지 않는다", async ({ page, browser }) => {
  const previous = await setExtension(page, first);
  const native = await browser.newPage({ javaScriptEnabled: false });
  try {
    await native.goto(page.url());
    await expect(field(native)).toHaveValue(first);
    await setExtension(page, second);
    const save = form(native).getByRole("button", { name: "확장 ID 저장" });
    await field(native).fill("잘못된 ID");
    await save.click();
    await expect(native.locator("#extensionId-error")).toContainText("32자");
    await expect(field(native)).toHaveValue("잘못된 ID");
    await field(native).fill("");
    await save.click();
    await expect(form(native).getByRole("status")).toContainText(second);
    await expect(field(native)).toHaveValue("");
    await page.reload();
    await expect(field(page)).toHaveValue(second);

    await form(native).getByRole("button", { name: "현재 값 확인 후 다시 저장" }).click();
    await expect(form(native).getByRole("status")).toContainText("확장 ID를 지웠습니다.");
    await page.reload();
    await expect(field(page)).toHaveValue("");
  } finally {
    await native.close();
    await setExtension(page, previous);
  }
});
