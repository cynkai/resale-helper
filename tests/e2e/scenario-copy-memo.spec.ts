import { expect, test } from "@playwright/test";

test("비용을 베껴 와도 작성 중인 계산 메모는 유지되고 저장된다", async ({ page }) => {
  await page.goto("/presets");
  await page.locator("#preset-new-name").fill("메모 보존 택배 비용");
  for (const field of ["feeAmount", "packing", "transport"]) {
    await page.locator(`#preset-new-${field}`).fill("0");
  }
  await page.locator("#preset-new-shipping").fill("3000");
  await page.locator("#preset-new-expectedMinutes").fill("30");
  await page.getByRole("button", { name: "묶음 만들기" }).click();
  await expect(page.getByRole("heading", { name: /내 묶음/ })).toBeVisible();
  await expect(page.locator('[data-testid^="preset-"]').filter({ has: page.locator('input[value="메모 보존 택배 비용"]') })).toHaveCount(1);

  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("메모 보존 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);

  const form = page.getByTestId("scenario-DIRECT");
  await form.locator("#direct-saleAmount").fill("25000");
  await form.locator("#direct-channel").fill("동네 장터");
  await form.locator("#direct-memo").fill("포장 상태 확인 후 발송");
  await form.locator("#direct-copy").selectOption({ label: "내 비용 묶음: 메모 보존 택배 비용" });
  await expect(form.locator("#direct-memo")).toHaveValue("포장 상태 확인 후 발송");
  await expect(form.locator("#direct-shipping")).toHaveValue("3000");
  await expect(form.locator("#direct-saleAmount")).toHaveValue("25000");
  await expect(form.locator("#direct-channel")).toHaveValue("동네 장터");

  await form.locator("#direct-memo").fill("완충재 추가 후 발송");
  await form.locator("#direct-copy").selectOption({ label: "내 비용 묶음: 메모 보존 택배 비용" });
  await expect(form.locator("#direct-memo")).toHaveValue("완충재 추가 후 발송");
  await form.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("22,000원");
  await page.reload();
  await expect(form.locator("#direct-memo")).toHaveValue("완충재 추가 후 발송");
});
