import { expect, test } from "@playwright/test";

test("최근 판매처의 비용으로 손익분기를 비교하고 자료 점검에도 같은 결과를 쓴다", async ({ page }, testInfo) => {
  // Given: 업체 15,000원, 택배 비용 3,000원, 직거래 비용 0원.
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("판매처별 손익분기 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  const itemId = itemPath.split("/").pop();
  const buyback = page.getByTestId("scenario-BUYBACK");
  await buyback.locator("#buyback-saleAmount").fill("15000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) await buyback.locator(`#buyback-${field}`).fill("0");
  await buyback.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("15,000원");
  const direct = page.getByTestId("scenario-DIRECT");
  await direct.locator("#direct-channel").fill("택배 장터");
  await direct.locator("#direct-saleAmount").fill("24000");
  await direct.locator("#direct-shipping").fill("3000");
  for (const field of ["feeAmount", "packing", "transport"]) await direct.locator(`#direct-${field}`).fill("0");
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("21,000원");
  const add = page.getByTestId("add-scenario-DIRECT");
  await add.locator("summary").click();
  await add.locator("#direct-new-channel").fill("직거래 장터");
  await add.locator("#direct-new-saleAmount").fill("24000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) await add.locator(`#direct-new-${field}`).fill("0");
  await add.getByRole("button", { name: "새 계산 저장" }).click();
  await expect(page.getByTestId("needs-primary-DIRECT")).toBeVisible();
  const shipping = direct.locator('[data-testid^="scenario-DIRECT-"]').filter({ hasText: "택배 장터" });
  await shipping.getByRole("button", { name: "기준으로 쓰기" }).click();
  await expect(page.getByTestId("needs-primary-DIRECT")).toHaveCount(0);

  // When: 같은 17,000원을 두 판매처에 순서대로 올린다.
  for (const [date, channel, threshold, below] of [
    ["2026-01-05", "직거래 장터", "15,000원", false],
    ["2026-01-06", "택배 장터".normalize("NFD"), "18,000원", true],
    ["2026-01-07", "계산 없는 장터", null, false],
  ] as const) {
    const posted = page.getByTestId("posted-prices");
    await posted.locator("#posted-postedDate").fill(date);
    await posted.locator("#posted-amount").fill("17000");
    await posted.locator("#posted-channel").fill(channel);
    await posted.getByRole("button", { name: "올린 가격 기록" }).click();
    await expect(posted.getByText(date, { exact: true })).toBeVisible();

    // Then: 해당 비용의 손익분기만 표시하며, 계산 없는 판매처는 비교하지 않는다.
    const summary = page.getByTestId("posted-summary");
    if (threshold === null) await expect(summary).not.toContainText("손익분기 개인 판매금액");
    else await expect(summary).toContainText(`손익분기 개인 판매금액(${threshold})${below ? "보다 낮음" : " 이상"}`);
    await posted.screenshot({ path: testInfo.outputPath(`posted-${date}.png`) });
    await page.goto("/checkup?kind=POSTED_BELOW_BREAK_EVEN");
    const finding = page.getByTestId(`checkup-${itemId}`);
    if (date !== "2026-01-05") {
      await expect(finding).toContainText("손익분기 개인 판매금액 18,000원보다");
      await expect(finding).toContainText("택배 장터".normalize("NFD"));
      await expect(finding).toContainText("2026-01-06");
      await finding.getByRole("link", { name: "이 가격 기록 보기" }).click();
      await expect(page.locator("li:target")).toContainText("2026-01-06");
      await expect(page.locator("li:target")).toContainText("택배 장터".normalize("NFD"));
    } else await expect(finding).toHaveCount(0);
    await page.goto(itemPath);
  }
  const posted = page.getByTestId("posted-prices");
  await posted.locator("#posted-postedDate").fill("2026-01-08");
  await posted.locator("#posted-amount").fill("18000");
  await posted.locator("#posted-channel").fill("택배 장터");
  await posted.getByRole("button", { name: "올린 가격 기록" }).click();
  await expect(posted.getByText("2026-01-08", { exact: true })).toBeVisible();
  await page.goto("/checkup?kind=POSTED_BELOW_BREAK_EVEN");
  await expect(page.getByTestId(`checkup-${itemId}`)).toHaveCount(0);
});
