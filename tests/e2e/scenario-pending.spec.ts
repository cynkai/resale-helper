import { expect, test } from "@playwright/test";

test("계산을 저장하는 동안 입력을 잠그고 완료 후 새로 고친 비용을 저장한다", async ({ page }) => {
  // Given: a complete calculation ready to submit.
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("계산 저장 중 입력 보호");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();
  const form = page.getByTestId("scenario-DIRECT").locator("form").first();
  await form.locator('[name="saleAmount"]').fill("20000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) {
    await form.locator(`[name="${field}"]`).fill("0");
  }
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(itemUrl, async (route) => {
    if (route.request().method() === "POST") {
      started.resolve();
      await release.promise;
    }
    await route.continue();
  });
  // When: the save response is delayed, all editable calculation controls stay locked.
  try {
    await form.getByRole("button", { name: "금액·비용 저장" }).click();
    await started.promise;
    await expect(form).toHaveAttribute("aria-busy", "true");
    for (const field of ["channel", "saleAmount", "feeAmount", "shipping", "packing", "transport", "expectedMinutes", "memo"]) {
      await expect(form.locator(`[name="${field}"]`)).toBeDisabled();
    }
    await expect(form.getByRole("radio", { name: "비율(%)" })).toBeDisabled();
    await expect(form.locator("#direct-basis")).toBeDisabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  // Then: the submitted amount is saved; a later edit is saved and survives reload.
  await expect(form.getByRole("status")).toHaveText("저장했습니다.");
  await expect(form.locator('[name="shipping"]')).toBeEnabled();
  await form.locator('[name="shipping"]').fill("3000");
  await form.locator('[name="memo"]').fill("배송비 확인 후 수정");
  await form.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("17,000원");
  await page.reload();
  await expect(form.locator('[name="shipping"]')).toHaveValue("3000");
  await expect(form.locator('[name="memo"]')).toHaveValue("배송비 확인 후 수정");
});
