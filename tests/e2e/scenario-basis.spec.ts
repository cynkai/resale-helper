import { expect, test, type Page } from "@playwright/test";

async function createQuotedScenario(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemUrl = page.url();

  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#priceType").selectOption("BUYBACK_QUOTE");
  await page.locator("#amount").fill("12000");
  await page.locator("#sourceName").fill("동네 매입점");
  await page.locator("#memo").fill("매장을 방문해 받은 견적");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  await expect(page).toHaveURL(/#prices$/);
  const form = page.getByTestId("scenario-BUYBACK");
  await form.locator("#buyback-basis").selectOption({ index: 1 });
  await expect(form.locator("#buyback-saleAmount")).toHaveValue("12000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) {
    await form.locator(`#buyback-${field}`).fill("0");
  }
  await form.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("12,000원");
  return itemUrl;
}

test("다른 탭에서 바뀐 견적은 수수료만 저장해도 적용되지 않고, 새 금액을 확인한 뒤 반영된다", async ({ page, context }) => {
  const itemUrl = await createQuotedScenario(page, "기준 견적 변경 게임기");
  await page.getByRole("button", { name: "업체에 판매(매입)로 정하기" }).click();
  await expect(page.getByTestId("chosen")).toContainText("12,000원");
  const form = page.getByTestId("scenario-BUYBACK");
  const save = form.getByRole("button", { name: "금액·비용 저장" });
  await form.locator("#buyback-feeAmount").fill("500");

  const other = await context.newPage();
  await other.goto(itemUrl);
  await other.getByRole("row", { name: /동네 매입점/ }).getByRole("link", { name: "수정" }).click();
  await other.locator("#amount").fill("18000");
  await other.getByRole("button", { name: "가격 자료 저장" }).click();
  await expect(other.getByTestId("basis-issues-BUYBACK")).toContainText("금액이 저장 후 바뀌었습니다");

  await save.click();
  await expect(form).toContainText("기준 자료의 금액이나 유형이 바뀌었습니다");
  await expect(form.locator("#buyback-saleAmount")).toHaveValue("12000");
  await expect(form.locator("#buyback-feeAmount")).toHaveValue("500");
  await other.reload();
  await expect(other.locator("#buyback-feeAmount")).toHaveValue("0");

  await other.goto(`${itemUrl}/summary`);
  const summaryRow = other.getByRole("region", { name: "내 계산" }).getByRole("listitem");
  await expect(summaryRow).toContainText("저장 당시 기준 금액 12,000원");
  await expect(summaryRow).toContainText("실수령액 재확인 필요");
  await expect(summaryRow).not.toContainText("예상 실수령액 12,000원");
  await expect(other.getByTestId("summary-quotes")).toContainText("18,000원");

  await form.getByRole("button", { name: "최신 기준 금액 적용" }).click();
  await expect(form.locator("#buyback-saleAmount")).toHaveValue("18000");
  await save.click();
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("17,500원");
  await expect(page.getByTestId("basis-issues-BUYBACK")).toHaveCount(0);
  await expect(page.getByTestId("choice-outdated")).toBeVisible();
  await expect(page.getByTestId("chosen")).toContainText("12,000원");
  await other.reload();
  await expect(summaryRow).toContainText("예상 실수령액 17,500원");
  await expect(summaryRow).toContainText("고른 뒤 계산이 바뀜");
});

test("휴지통에 넣거나 완전히 삭제한 견적은 수동 입력을 직접 선택해야 바꿀 수 있다", async ({ page, context }) => {
  const itemUrl = await createQuotedScenario(page, "기준 견적 삭제 게임기");
  const form = page.getByTestId("scenario-BUYBACK");
  const basis = form.locator("#buyback-basis");
  const amount = form.locator("#buyback-saleAmount");
  const fee = form.locator("#buyback-feeAmount");
  const save = form.getByRole("button", { name: "금액·비용 저장" });
  const priceId = await basis.inputValue();
  await fee.fill("300");

  const other = await context.newPage();
  await other.goto(itemUrl);
  other.once("dialog", (dialog) => void dialog.accept());
  await other.getByRole("row", { name: /동네 매입점/ }).getByRole("button", { name: "삭제", exact: true }).click();
  await expect(other.getByTestId("basis-issues-BUYBACK")).toContainText("삭제되었습니다");
  await save.click();
  await expect(form).toContainText("선택한 가격 자료를 찾을 수 없습니다");
  await expect(amount).toHaveValue("12000");
  await expect(fee).toHaveValue("300");

  await other.goto("/trash");
  const trashed = other.getByTestId(`trashed-price-${priceId}`);
  other.once("dialog", (dialog) => void dialog.accept());
  await trashed.getByRole("button", { name: "완전히 지우기" }).click();
  await expect(trashed).toHaveCount(0);
  await page.reload();
  await expect(basis.locator("option:checked")).toContainText("이전 기준 자료");
  await expect(amount).toHaveValue("12000");
  await expect(fee).toHaveValue("0");
  await fee.fill("300");
  await save.click();
  await expect(form.locator("#buyback-basis-error")).toBeVisible();
  await expect(page.getByTestId("basis-issues-BUYBACK")).toContainText("삭제되었습니다");
  await other.goto(itemUrl);
  await expect(other.locator("#buyback-feeAmount")).toHaveValue("0");
  await expect(other.locator("#buyback-basis option:checked")).toContainText("이전 기준 자료");

  await basis.selectOption({ label: "예상 금액을 직접 입력" });
  await expect(amount).toHaveValue("");
  await amount.fill("9000");
  await save.click();
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("8,700원");
  await page.reload();
  await expect(form).toContainText("직접 입력한 예상 금액");
  await expect(page.getByTestId("basis-issues-BUYBACK")).toHaveCount(0);
  await expect(page.getByTestId("net-BUYBACK")).toHaveText("8,700원");
});
