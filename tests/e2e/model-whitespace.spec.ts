import { expect, test } from "@playwright/test";

test("붙여 넣은 모델 코드의 특수 공백과 무관하게 검색하고 보유 물건·이전 판매를 확인한다", async ({ page }) => {
  let currentPath = "";
  for (const [name, identifier] of [
    ["공백 확인 기준 기기", "UX-4827"],
    ["공백 확인 보유 기기", "ux\u00a04827"],
    ["공백 확인 판매 기기", "UX\u202f4827"],
  ] as const) {
    await page.goto("/items/new");
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#identifier").fill(identifier);
    await page.locator("#name").fill(name);
    await page.locator("#condition").selectOption("GOOD");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
    if (name === "공백 확인 기준 기기") currentPath = new URL(page.url()).pathname;
  }
  await page.locator("#result-channel").fill("직거래");
  await page.locator("#result-amount").fill("18000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("18,000원");

  await page.goto("/");
  await page.getByRole("search").getByLabel("검색").fill("u\u3000x4827");
  await page.getByRole("search").getByRole("button").click();
  for (const name of ["공백 확인 기준 기기", "공백 확인 보유 기기", "공백 확인 판매 기기"]) {
    await expect(page.getByRole("link", { name })).toBeVisible();
  }
  await page.goto(currentPath);
  await expect(page.getByTestId("same-identifier-items")).toContainText("공백 확인 보유 기기");
  await expect(page.getByTestId("same-identifier-items")).not.toContainText("공백 확인 판매 기기");
  await expect(page.getByTestId("past-sales")).toContainText("공백 확인 판매 기기");
  await expect(page.getByTestId("past-sales")).toContainText("18,000원");
});
