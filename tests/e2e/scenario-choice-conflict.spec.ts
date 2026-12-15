import { expect, test } from "@playwright/test";

test("예전 계산을 보고 선택하면 최신 비용을 확인한 뒤에만 선택 당시 값으로 저장한다", async ({ page, context }, testInfo) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("선택 직전 계산 변경 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();
  const direct = page.getByTestId("scenario-DIRECT");
  await direct.locator("#direct-saleAmount").fill("24000");
  await direct.locator("#direct-shipping").fill("3000");
  for (const field of ["feeAmount", "packing", "transport"]) await direct.locator(`#direct-${field}`).fill("0");
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("21,000원");

  const buyback = page.getByTestId("scenario-BUYBACK");
  await buyback.locator("#buyback-saleAmount").fill("10000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) await buyback.locator(`#buyback-${field}`).fill("0");
  await buyback.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("10,000원");

  const stale = await context.newPage();
  await stale.goto(itemUrl);
  await expect(stale.getByTestId("net-DIRECT")).toHaveText("21,000원");
  await direct.locator("#direct-shipping").fill("8000");
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("16,000원");
  await stale.getByRole("button", { name: "개인에게 직접 판매로 정하기" }).click();
  await expect(stale.locator("#choose").getByRole("alert")).toContainText("최신 금액과 비용");
  await expect(stale.getByRole("button", { name: "개인에게 직접 판매로 정하기" })).toBeDisabled();
  await stale.locator("#choose").screenshot({ path: testInfo.outputPath("changed-cost-choice.png") });
  await page.reload();
  await expect(page.getByTestId("chosen")).toHaveCount(0);

  stale.once("dialog", dialog => dialog.accept());
  await stale.locator("#choose").getByRole("button", { name: "이 화면에 최신 내용 불러오기" }).click();
  await expect(stale.getByTestId("net-DIRECT")).toHaveText("16,000원");
  await stale.getByRole("button", { name: "개인에게 직접 판매로 정하기" }).click();
  await expect(stale.getByTestId("chosen")).toContainText("선택 당시 금액 24,000원, 예상 실수령액 16,000원");
  await page.reload();
  await page.getByRole("button", { name: "업체에 판매(매입)로 정하기" }).click();
  await expect(page.getByTestId("chosen")).toContainText("예상 실수령액 10,000원");
  await stale.getByRole("button", { name: "선택 취소", exact: true }).click();
  await expect(stale.locator("#choose").getByRole("alert")).toContainText("선택한 방법을 확인");
  await page.reload();
  await expect(page.getByTestId("chosen")).toContainText("예상 실수령액 10,000원");
  stale.once("dialog", dialog => dialog.accept());
  await stale.locator("#choose").getByRole("button", { name: "이 화면에 최신 내용 불러오기" }).click();
  await expect(stale.getByTestId("chosen")).toContainText("예상 실수령액 10,000원");
  await stale.getByRole("button", { name: "선택 취소", exact: true }).click();
  await expect(stale.getByTestId("chosen")).toHaveCount(0);
  await stale.close();
});
