import { expect, test } from "@playwright/test";

test("제안의 정확한 판매처를 우선하고 모호한 이름은 기준 계산을 정해야 계산한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("제안 판매처 대소문자 비교");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);

  const direct = page.getByTestId("scenario-DIRECT");
  await direct.locator("#direct-channel").fill("Local");
  await direct.locator("#direct-saleAmount").fill("20000");
  await direct.locator("#direct-feeAmount").fill("1000");
  for (const field of ["shipping", "packing", "transport"]) {
    await direct.locator(`#direct-${field}`).fill("0");
  }
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("19,000원");

  const add = page.getByTestId("add-scenario-DIRECT");
  await add.locator("summary").click();
  await add.locator("#direct-new-channel").fill("LOCAL");
  await add.locator("#direct-new-saleAmount").fill("20000");
  await add.locator("#direct-new-feeAmount").fill("3000");
  for (const field of ["shipping", "packing", "transport"]) {
    await add.locator(`#direct-new-${field}`).fill("0");
  }
  await add.getByRole("button", { name: "새 계산 저장" }).click();
  await expect(page.getByTestId("needs-primary-DIRECT")).toBeVisible();

  await page.locator("#offer-channel").fill("LOCAL");
  await page.locator("#offer-amount").fill("18000");
  await page.getByRole("button", { name: "제안 기록", exact: true }).click();
  const exact = page.locator('li[data-testid^="offer-"]').filter({
    has: page.getByText("18,000원", { exact: true }),
  });
  await expect(exact).toContainText("개인에게 직접 판매 · LOCAL 계산");
  await expect(exact.locator("ul strong")).toHaveText("15,000원");
  await expect(page.locator("#offer-amount")).toHaveValue("");

  await page.locator("#offer-channel").fill("local");
  await page.locator("#offer-amount").fill("19000");
  await page.getByRole("button", { name: "제안 기록", exact: true }).click();
  const ambiguous = page.locator('li[data-testid^="offer-"]').filter({
    has: page.getByText("19,000원", { exact: true }),
  });
  await expect(ambiguous).toBeVisible();
  await expect(ambiguous.locator("ul")).toHaveCount(0);
  await expect(ambiguous).toContainText("기준 계산을 정하면");

  const second = page.locator('[data-testid^="scenario-DIRECT-"]').filter({
    has: page.getByText("LOCAL", { exact: true }),
  });
  await second.getByRole("button", { name: "기준으로 쓰기" }).click();
  await expect(ambiguous).toContainText("개인에게 직접 판매 · LOCAL 계산");
  await expect(ambiguous.locator("ul strong")).toHaveText("16,000원");
  await expect(exact.locator("ul strong")).toHaveText("15,000원");
});
