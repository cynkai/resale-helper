import { expect, test } from "@playwright/test";

test("점검을 항목별로 좁혀 보고 해당 견적과 제안으로 이동한다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /데모 보기/ }).click();
  await page.getByRole("link", { name: "점검", exact: true }).click();

  const filters = page.getByRole("navigation", { name: "점검 항목 거르기" });
  const expired = filters.getByRole("link", { name: "만료된 견적 1건" });
  const valid = filters.getByRole("link", { name: "유효기간이 남은 견적 1건" });
  const offers = filters.getByRole("link", { name: "답하지 않은 제안 1건" });
  const expiredQuote = page.getByRole("link", { name: "가상매입 센터 9,000원" });
  const validQuote = page.getByRole("link", { name: "가상매입 서점 7,500원" });
  const receivedOffer = page.getByRole("link", { name: "받은 제안 보기" });

  await expect(validQuote).toBeVisible();
  await expect(receivedOffer).toBeVisible();
  await expired.click();
  await expect(page).toHaveURL(/\?kind=QUOTE_EXPIRED$/);
  await expect(expired).toHaveAttribute("aria-current", "true");
  await expect(valid).toBeVisible();
  await expect(validQuote).toHaveCount(0);
  await expect(receivedOffer).toHaveCount(0);

  await expiredQuote.click();
  await expect(page).toHaveURL(/#price-\d+$/);
  await expect(page.locator("tr:target")).toContainText("가상매입 센터");

  await page.goBack();
  await expect(expired).toHaveAttribute("aria-current", "true");
  await offers.click();
  await expect(expiredQuote).toHaveCount(0);
  await receivedOffer.click();
  await expect(page).toHaveURL(/#offers$/);
  await expect(page.locator("#offers:target")).toContainText("답하지 않음 1건");

  await page.goto("/checkup?kind=OLD_DATA");
  await expect(page.getByText("이 조건에 해당하는 점검 항목이 없습니다.")).toBeVisible();
  await filters.getByRole("link", { name: "모든 항목" }).click();
  await expect(expiredQuote).toBeVisible();
  await expect(validQuote).toBeVisible();

  await page.goto("/checkup?kind=unknown");
  await expect(filters.getByRole("link", { name: "모든 항목" })).toHaveAttribute("aria-current", "true");
});

test("오래된 비교 자료의 정확한 행으로 이동하고 오늘 다시 확인하면 점검에서 빠진다", async ({ page }) => {
  const itemName = "오래된 가격 점검용 기기";
  const eligibleSource = "오래된 가격 점검 장터";
  const excludedSource = "다른 모델 가격 점검 장터";
  const homeCheckup = page.getByTestId("checkup-link");
  await page.goto("/");
  await page.getByRole("button", { name: /데모 보기/ }).click();
  await expect(homeCheckup).toHaveText(/^다시 확인할 물건 \d+개$/);
  const initialAttention = Number((await homeCheckup.innerText()).match(/\d+/)?.[0]);

  await page.getByRole("link", { name: "물건 등록", exact: true }).click();
  await page.locator("#category").selectOption("ELECTRONICS");
  await page.locator("#identifier").fill("CHECKUP-100");
  await page.locator("#name").fill(itemName);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  const itemId = itemPath.split("/").at(-1);

  try {
    for (const [source, model] of [[eligibleSource, "CHECKUP-100"], [excludedSource, "CHECKUP-200"]] as const) {
      await page.getByRole("link", { name: "가격 자료 추가" }).click();
      await page.locator("#amount").fill("17000");
      await page.locator("#sourceName").fill(source);
      await page.locator("#productIdentifier").fill(model);
      await page.locator("#checkedDate").fill("2000-01-01");
      await page.getByRole("button", { name: "가격 자료 저장" }).click();
      await expect(page).toHaveURL(/\/items\/\d+#prices$/);
    }

    await page.getByRole("link", { name: "내 물건", exact: true }).click();
    await expect(homeCheckup).toHaveText(`다시 확인할 물건 ${initialAttention + 1}개`);
    await homeCheckup.click();
    const filters = page.getByRole("navigation", { name: "점검 항목 거르기" });
    await filters.getByRole("link", { name: "오래된 자료 1건" }).click();
    await expect(page).toHaveURL(/\/checkup\?kind=OLD_DATA$/);
    const itemFindings = page.getByTestId(`checkup-${itemId}`);
    await itemFindings.locator("summary").filter({ hasText: "오래된 자료 1건" }).click();
    await expect(itemFindings.getByRole("link", { name: new RegExp(excludedSource) })).toHaveCount(0);
    await itemFindings.getByRole("link", { name: new RegExp(eligibleSource) }).click();

    await expect(page).toHaveURL(/\/items\/\d+\?days=all#price-\d+$/);
    const target = page.locator("tr:target");
    await expect(target).toContainText(eligibleSource);
    await expect(target.getByText("비교에 포함", { exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: excludedSource })).toContainText("다른 상품");

    page.once("dialog", (dialog) => void dialog.accept());
    await target.getByRole("button", { name: "오늘 다시 확인함" }).click();
    await expect(page.getByRole("row").filter({ hasText: eligibleSource }).getByText("오늘 확인", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "점검", exact: true }).click();
    await filters.getByRole("link", { name: "오래된 자료 0건" }).click();
    await expect(page.getByText("이 조건에 해당하는 점검 항목이 없습니다.")).toBeVisible();
    await page.getByRole("link", { name: "내 물건", exact: true }).click();
    await expect(homeCheckup).toHaveText(`다시 확인할 물건 ${initialAttention}개`);
  } finally {
    await page.goto(itemPath);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "물건 삭제", exact: true }).click();
    await expect(page.getByTestId("trashed-notice")).toBeVisible();
    await page.goto("/trash");
    const trashed = page.getByTestId(`trashed-${itemId}`);
    page.once("dialog", (dialog) => void dialog.accept());
    await trashed.getByRole("button", { name: "완전히 지우기" }).click();
    await expect(trashed).toHaveCount(0);
  }
});
