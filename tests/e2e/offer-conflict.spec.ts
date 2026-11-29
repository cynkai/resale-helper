import { expect, test } from "@playwright/test";

test("다른 탭에서 결정한 제안은 오래된 화면에서 거절하거나 지우지 않고 최신 상태를 확인한다", async ({ page, context }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("제안 충돌 확인용 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();
  await page.locator("#offer-channel").fill("직거래 구매자");
  await page.locator("#offer-amount").fill("17000");
  await page.getByRole("button", { name: "제안 기록", exact: true }).click();
  const row = page.locator('li[data-testid^="offer-"]');
  await expect(row).toHaveCount(1);
  const staleChange = await context.newPage();
  const staleDelete = await context.newPage();
  await staleChange.goto(itemUrl);
  await staleDelete.goto(itemUrl);
  await staleChange.locator("#result-memo").fill("아직 저장하지 않은 판매 메모");
  await page.getByRole("button", { name: "받기로 함으로 표시", exact: true }).click();
  await expect(row.getByText("받기로 함", { exact: true })).toBeVisible();

  await staleChange.getByRole("button", { name: "거절함으로 표시", exact: true }).click();
  staleDelete.once("dialog", (dialog) => dialog.accept());
  await staleDelete.locator('li[data-testid^="offer-"]').getByRole("button", { name: "지우기", exact: true }).click();

  for (const stale of [staleChange, staleDelete]) {
    const staleRow = stale.locator('li[data-testid^="offer-"]');
    await expect(staleRow.getByRole("alert")).toContainText("최신 제안을 확인해 주세요");
    await expect(staleRow.getByRole("button", { name: "거절함으로 표시", exact: true })).toBeDisabled();
    await expect(staleRow.getByRole("button", { name: "지우기", exact: true })).toBeDisabled();
  }
  await page.reload();
  await expect(row.getByText("받기로 함", { exact: true })).toBeVisible();
  await expect(page.getByTestId("offer-counts")).toContainText("받기로 함 1건");

  await staleChange.getByRole("button", { name: "최신 제안 불러오기", exact: true }).click();
  const freshRow = staleChange.locator('li[data-testid^="offer-"]');
  await expect(freshRow.getByRole("alert")).toHaveCount(0);
  await expect(staleChange.locator("#result-memo")).toHaveValue("아직 저장하지 않은 판매 메모");
  await expect(freshRow.getByText("받기로 함", { exact: true })).toBeVisible();
  await freshRow.getByRole("button", { name: "거절함으로 표시", exact: true }).click();
  await expect(freshRow.getByText("거절함", { exact: true })).toBeVisible();
  await freshRow.getByRole("button", { name: "답하지 않음으로 되돌리기", exact: true }).click();
  await expect(freshRow.getByText("답하지 않음", { exact: true })).toBeVisible();
  await staleDelete.getByRole("button", { name: "최신 제안 불러오기", exact: true }).click();
  const resetRow = staleDelete.locator('li[data-testid^="offer-"]');
  await expect(resetRow.getByRole("alert")).toHaveCount(0);
  await expect(resetRow.getByRole("button", { name: "받기로 함으로 표시", exact: true })).toBeEnabled();
  staleChange.once("dialog", (dialog) => dialog.accept());
  await freshRow.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(freshRow).toHaveCount(0);
  staleDelete.once("dialog", (dialog) => dialog.accept());
  await resetRow.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(resetRow.getByRole("alert")).toBeVisible();
  await staleDelete.getByRole("button", { name: "최신 제안 불러오기", exact: true }).click();
  await expect(staleDelete.locator('li[data-testid^="offer-"]')).toHaveCount(0);
});
