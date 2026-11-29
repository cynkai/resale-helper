import { expect, test } from "@playwright/test";

test("계산의 원 수수료와 비율 수수료는 전환해도 따로 유지되고 선택한 단위로 저장된다", async ({ page }) => {
  // Given: a new calculation with a fixed fee draft.
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("수수료 단위 전환 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const form = page.getByTestId("scenario-DIRECT");
  await form.locator("#direct-saleAmount").fill("20000");
  for (const field of ["shipping", "packing", "transport"]) {
    await form.locator(`#direct-${field}`).fill("0");
  }
  await form.locator("#direct-feeAmount").fill("1000");

  // When: switching between the two units while composing the calculation.
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator("#direct-feeRate")).toHaveValue("");
  await form.locator("#direct-feeRate").fill("3.5");
  await form.getByRole("radio", { name: "금액(원)" }).check();
  await expect(form.locator("#direct-feeAmount")).toHaveValue("1000");
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator("#direct-feeRate")).toHaveValue("3.5");
  await form.getByRole("button", { name: "금액·비용 저장" }).click();

  // Then: the 3.5 percent fee is persisted and computes 19,300 KRW net.
  await expect(page.getByTestId("net-DIRECT")).toHaveText("19,300원");
  await page.reload();
  await expect(form.locator("#direct-feeRate")).toHaveValue("3.5");
  await expect(page.getByTestId("net-DIRECT")).toHaveText("19,300원");
  await form.getByRole("radio", { name: "금액(원)" }).check();
  await expect(form.locator("#direct-feeAmount")).toHaveValue("");
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator("#direct-feeRate")).toHaveValue("3.5");
});

test("비용 묶음의 수수료도 단위별로 유지하고 새 묶음 저장 뒤에는 입력을 비운다", async ({ page }) => {
  // Given: a new cost preset with an amount fee draft.
  await page.goto("/presets");
  const form = page.locator("form").filter({ has: page.locator("#preset-new-name") });
  await form.locator('[name="name"]').fill("수수료 전환 비용 묶음");
  await form.locator('[name="feeAmount"]').fill("1000");

  // When: switching units and saving the rate fee.
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator('[name="feeRate"]')).toHaveValue("");
  await form.locator('[name="feeRate"]').fill("3.5");
  await form.getByRole("radio", { name: "금액(원)" }).check();
  await expect(form.locator('[name="feeAmount"]')).toHaveValue("1000");
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator('[name="feeRate"]')).toHaveValue("3.5");
  await form.getByRole("button", { name: "묶음 만들기" }).click();

  // Then: the saved rate remains 3.5, and the new preset starts empty.
  const saved = page.locator('[data-testid^="preset-"]').filter({ has: page.locator('input[value="수수료 전환 비용 묶음"]') });
  await expect(saved).toHaveCount(1);
  await expect(saved.locator('[name="feeRate"]')).toHaveValue("3.5");
  await expect(form.locator('[name="feeAmount"]')).toHaveValue("");
  await form.getByRole("radio", { name: "비율(%)" }).check();
  await expect(form.locator('[name="feeRate"]')).toHaveValue("");
  await page.reload();
  await expect(saved.locator('[name="feeRate"]')).toHaveValue("3.5");
  await saved.getByRole("radio", { name: "금액(원)" }).check();
  await expect(saved.locator('[name="feeAmount"]')).toHaveValue("");
  await saved.getByRole("radio", { name: "비율(%)" }).check();
  await expect(saved.locator('[name="feeRate"]')).toHaveValue("3.5");
});
