import { expect, test } from "@playwright/test";

test("게시 가격 오타를 수정하면 같은 날 입력 순서를 유지하고 이전 탭의 수정과 삭제를 막는다", async ({ page, context }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("같은 날 게시 가격 정정");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const path = new URL(page.url()).pathname;
  const posted = page.getByTestId("posted-prices");
  for (const amount of ["20000", "15000"]) {
    await page.locator("#posted-postedDate").fill("2026-01-01");
    await page.locator("#posted-amount").fill(amount);
    await page.locator("#posted-channel").fill("장터");
    await posted.getByRole("button", { name: "올린 가격 기록" }).click();
    await expect(page.locator("#posted-amount")).toHaveValue("");
  }
  await page.goto(`${path}?days=30`);
  const rows = posted.locator("li[data-testid]");
  const firstId = await rows.first().getAttribute("id");
  const secondId = await rows.nth(1).getAttribute("id");
  const oldList = await context.newPage();
  await oldList.goto(page.url());
  await rows.first().getByRole("link", { name: "수정" }).click();
  await expect(page).toHaveURL(/\/posted\/\d+\/edit\?days=30$/);
  const oldEdit = await context.newPage();
  await oldEdit.goto(page.url());
  await oldEdit.locator("#posted-memo").fill("오래된 탭의 메모");
  await expect(page.locator("#posted-amount")).toHaveValue("20000");
  await page.locator("#posted-amount").fill("21000");
  await page.getByRole("button", { name: "수정 저장" }).click();
  await expect(page).toHaveURL(url => url.pathname === path && url.searchParams.get("days") === "30" && url.hash === `#${firstId}`);
  await expect(rows.first()).toHaveAttribute("id", firstId!);
  await expect(rows.nth(1)).toHaveAttribute("id", secondId!);
  await expect(page.getByTestId("posted-summary")).toContainText("처음 21,000원 → 지금 15,000원");
  await expect(rows.nth(1)).toContainText("-6,000원");

  await oldEdit.getByRole("button", { name: "수정 저장" }).click();
  await expect(oldEdit.getByTestId("edit-conflict").getByRole("alert")).toContainText("다른 화면에서");
  await expect(oldEdit.locator("#posted-memo")).toHaveValue("오래된 탭의 메모");
  oldList.once("dialog", dialog => dialog.accept());
  await oldList.getByTestId(firstId!).getByRole("button", { name: "지우기" }).click();
  await expect(oldList.getByTestId(firstId!).getByRole("alert")).toContainText("다른 화면에서");
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("21,000원");
});

test("여러 판매처의 가격 이력을 적으면 같은 판매처의 변경만 세고 판매일 당시 횟수를 돌아본다", async ({ page }, testInfo) => {
  // Given: 두 판매처의 가격을 날짜순과 다르게 적고 판매 이후의 변경도 남긴다.
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("판매처별 가격 변경 게임기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemId = new URL(page.url()).pathname.split("/").pop();
  const posted = page.getByTestId("posted-prices");
  for (const [date, amount, channel] of [
    ["2026-01-03", "25000", "market a"],
    ["2026-01-01", "30000", "Market   A"],
    ["2026-01-02", "20000", "장터 B"],
    ["2026-01-04", "22000", "장터 B"],
    ["2026-01-06", "23000", "Market A"],
  ] as const) {
    await posted.locator("#posted-postedDate").fill(date);
    await posted.locator("#posted-amount").fill(amount);
    await posted.locator("#posted-channel").fill(channel);
    await posted.getByRole("button", { name: "올린 가격 기록" }).click();
    await expect(posted.getByText(date, { exact: true })).toBeVisible();
  }

  // When: 각 이력과 요약을 확인하고 1월 4일에 판 결과를 기록한다.
  const records = posted.locator("li[data-testid]");
  await expect(records.filter({ hasText: "2026-01-02" })).not.toContainText("직전");
  await expect(records.filter({ hasText: "2026-01-03" })).toContainText("-5,000원");
  await expect(records.filter({ hasText: "2026-01-04" })).toContainText("+2,000원");
  await expect(page.getByTestId("posted-summary")).toContainText("내린 횟수 2번, 올린 횟수 1번");
  await posted.screenshot({ path: testInfo.outputPath("posted-channel-history.png") });
  await page.locator("#result-soldDate").fill("2026-01-04");
  await page.locator("#result-channel").fill("장터 B");
  await page.locator("#result-amount").fill("21000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("21,000원");
  await page.goto("/results");

  // Then: 전체 최초 가격은 유지하며 판매일까지 같은 판매처에서 내린 한 번만 표시한다.
  const history = page.getByTestId(`posted-first-${itemId}`);
  await expect(history).toContainText("처음 올린 가격 30,000원 · 1번 내림");
  await expect(page.getByTestId(`days-to-sell-${itemId}`)).toContainText("3일 만에 판매");
  await expect(page.getByTestId(`posted-channel-${itemId}`)).toContainText("첫 게시 가격 20,000원 · 판매금액 차이 +1,000원");
  await expect(page.getByTestId(`posted-channel-${itemId}`)).toContainText("판매일까지 마지막 게시 가격 22,000원 (2026-01-04) · 판매금액 차이 -1,000원");
  const csv = await page.request.get("/api/export/results?mode=real");
  expect(csv.ok()).toBeTruthy();
  const [header = "", ...recordsCsv] = (await csv.text()).replace(/^\uFEFF/, "").trim().split("\r\n");
  const record = recordsCsv.find((line) => line.startsWith("판매처별 가격 변경 게임기,"));
  expect(record).toBeDefined();
  const fields = record?.split(",") ?? [];
  const cells = Object.fromEntries(header.split(",").map((key, i) => [key, fields[i]]));
  expect(cells).toMatchObject({
    first_posted_price: "30000", first_posted_date: "2026-01-01", days_first_posted_to_sold: "3",
    sold_channel_first_posted_price: "20000", sold_channel_first_posted_date: "2026-01-02", sold_vs_channel_first_posted: "1000",
    sold_channel_last_posted_price: "22000", sold_channel_last_posted_date: "2026-01-04", sold_vs_channel_last_posted: "-1000",
  });
  await page.getByTestId(`review-${itemId}`).screenshot({ path: testInfo.outputPath("posted-channel-sale-review.png") });
});
