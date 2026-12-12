import { expect, test, type Page } from "@playwright/test";

async function openListedItem(page: Page, name: string) {
  await page.goto("/items/import");
  await page.locator("#csv-file").setInputFiles({
    name: "item.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`category,name,condition,status\nCONSOLE,${name},GOOD,LISTED`),
  });
  await page.getByRole("button", { name: "가져오기" }).click();
  await expect(page.locator("main")).toContainText("물건 1개를 등록");
  await page.goto(`/?q=${encodeURIComponent(name)}`);
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

test("자동으로 채운 제안을 다른 탭에서 거절하면 수동 입력을 보존하고 실제 판매 완료를 보류한다", async ({ page, context }) => {
  await openListedItem(page, "변경된 제안의 거래 기록");
  await page.locator("#offer-channel").fill("직거래");
  await page.locator("#offer-amount").fill("14000");
  await page.getByRole("button", { name: "제안 기록", exact: true }).click();
  const row = page.locator("#offers li[data-testid]");
  await row.getByRole("button", { name: "받기로 함으로 표시" }).click();
  await expect(page.locator("#result-channel")).toHaveValue("직거래");
  await expect(page.locator("#result-amount")).toHaveValue("14000");
  await page.locator("#result-amount").fill("13500");
  await page.locator("#result-memo").fill("실제 정산 내역");
  const other = await context.newPage();
  await other.goto(page.url());
  await other.locator("#offers").getByRole("button", { name: "거절함으로 표시" }).click();
  await expect(other.locator("#offers").getByText("거절함", { exact: true })).toBeVisible();

  const save = page.getByRole("button", { name: "판매 결과 저장" });
  await save.click();
  await expect(page.locator("#result").getByRole("status")).toContainText("받기로 한 제안이 바뀌어");
  await expect(page.getByTestId("result-summary")).toHaveCount(0);
  await expect(page.locator("#result-channel")).toHaveValue("");
  await expect(page.locator("#result-amount")).toHaveValue("13500");
  await expect(page.locator("#result-memo")).toHaveValue("실제 정산 내역");
  await page.locator("#result-channel").fill("다른 장터");
  await save.click();
  await expect(page.getByTestId("result-summary")).toContainText("13,500원");
  await other.close();
});

test("받기로 한 제안 여러 건에서 실제 거래를 골라 작성 중인 결과에 적용한다", async ({ page }) => {
  await openListedItem(page, "결과 선택 시험용 게임기");
  const amount = page.locator("#result-amount");
  const channel = page.locator("#result-channel");
  const memo = page.locator("#result-memo");
  for (const [offerChannel, offerAmount] of [["직거래", "12500"], ["택배 거래", "14000"]] as const) {
    await page.locator("#offer-channel").fill(offerChannel);
    await page.locator("#offer-amount").fill(offerAmount);
    await page.getByRole("button", { name: "제안 기록" }).click();
    const offer = page.locator("#offers li[data-testid]").filter({ hasText: offerChannel });
    await offer.getByRole("button", { name: "받기로 함으로 표시" }).click();
    await expect(offer.getByText("받기로 함", { exact: true })).toBeVisible();
    if (offerChannel === "직거래") {
      await expect(amount).toHaveValue(offerAmount);
      await memo.fill("반값 택배로 발송");
    }
  }
  await expect(amount).toHaveValue("");
  await expect(channel).toHaveValue("");
  await expect(memo).toHaveValue("반값 택배로 발송");
  const select = page.getByLabel("받기로 한 제안", { exact: true });
  const option = select.locator("option").filter({ hasText: "택배 거래" });
  await select.selectOption({ label: await option.innerText() });
  await page.getByRole("button", { name: "제안 내용 적용" }).click();
  await expect(amount).toHaveValue("14000");
  await expect(channel).toHaveValue("택배 거래");
  await expect(memo).toHaveValue("반값 택배로 발송");
  const longMemo = "가".repeat(1001);
  await memo.fill(longMemo);
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByText("메모는 1000자 이내로 입력해 주세요.")).toBeVisible();
  await expect(memo).toHaveValue(longMemo);
  await memo.fill("반값 택배로 발송");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("14,000원");
  await page.reload();
  await expect(channel).toHaveValue("택배 거래");
  await expect(memo).toHaveValue("반값 택배로 발송");
  await expect(select).toHaveCount(0);
});

test("거래 취소 후 판매 목록으로 돌아가고 이전 탭의 수정으로 결과가 되살아나지 않는다", async ({ page, context }) => {
  await openListedItem(page, "거래 취소 시험용 게임기");
  const itemUrl = page.url();
  const itemId = new URL(itemUrl).pathname.split("/").pop();
  const beforeFirstSale = await context.newPage();
  await beforeFirstSale.goto(itemUrl);
  await beforeFirstSale.locator("#result-channel").fill("이전 판매 초안");
  await beforeFirstSale.locator("#result-amount").fill("15000");
  await page.locator("#result-channel").fill("직거래");
  await page.locator("#result-amount").fill("17000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("17,000원");

  const stale = await context.newPage();
  await stale.goto(itemUrl);
  await stale.locator("#result-memo").fill("다른 탭에서 작성한 메모");
  const unrefreshed = await context.newPage();
  await unrefreshed.goto(itemUrl);
  await unrefreshed.locator("#result-memo").fill("판매 시각 정정");
  await page.getByLabel("삭제 후 물건 상태").selectOption("LISTED");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "결과 기록 삭제" }).click();
  await expect(page.getByTestId("result-summary")).toHaveCount(0);
  await expect(page.locator("#result-amount")).toHaveValue("");
  await page.goto("/results");
  await expect(page.getByTestId(`review-${itemId}`)).toHaveCount(0);
  await page.goto("/triage");
  await expect(page.getByTestId(`triage-${itemId}`)).toBeVisible();

  await beforeFirstSale.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(beforeFirstSale.locator("#result")).toContainText("다른 화면에서 판매 결과가 바뀌었습니다");
  await expect(beforeFirstSale.locator("#result-amount")).toHaveValue("15000");
  await expect(beforeFirstSale.getByRole("button", { name: "판매 결과 저장" })).toBeDisabled();
  await beforeFirstSale.close();

  await unrefreshed.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(unrefreshed.locator("#result")).toContainText("다른 화면에서 판매 결과가 바뀌었습니다");
  await expect(unrefreshed.locator("#result-memo")).toHaveValue("판매 시각 정정");
  await unrefreshed.close();

  // 이 탭에서도 제안을 추가하면 상세 화면에 최신 판매 상태가 도착한다.
  await stale.locator("#offer-channel").fill("새 제안");
  await stale.locator("#offer-amount").fill("16000");
  await stale.getByRole("button", { name: "제안 기록" }).click();
  await expect(stale.locator("#offers li[data-testid]").filter({ hasText: "새 제안" })).toBeVisible();
  await expect(stale.getByTestId("result-summary")).toHaveCount(0);
  await expect(stale.locator("#result-memo")).toHaveValue("다른 탭에서 작성한 메모");
  await expect(stale.locator("#result")).toContainText("다른 화면에서 판매 결과가 바뀌었습니다");
  await expect(stale.getByRole("button", { name: "판매 결과 저장" })).toBeDisabled();
  await stale.getByText("최신 결과 불러오기", { exact: true }).click();
  await expect(stale.locator("#result-amount")).toHaveValue("");
  await expect(stale.getByTestId("result-summary")).toHaveCount(0);
  await page.goto("/?status=LISTED");
  await expect(page.getByRole("link", { name: /거래 취소 시험용 게임기/ })).toBeVisible();
  await page.goto(itemUrl);
  await page.locator("#result-channel").fill("취소 후 새 거래");
  await page.locator("#result-amount").fill("18000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("18,000원");
  await page.reload();
  await expect(page.locator("#result-channel")).toHaveValue("취소 후 새 거래");
});

test("검색한 목록에서 거래를 취소해도 보던 목록의 조건을 유지한다", async ({ page }) => {
  const name = "거래 취소 목록 & + 확인";
  await openListedItem(page, name);
  await page.locator("#result-channel").fill("직거래");
  await page.locator("#result-amount").fill("17000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("17,000원");

  const list = new URLSearchParams({ q: name, category: "CONSOLE", status: "SOLD", sort: "name" }).toString();
  await page.goto(`/?${list}`);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(url => /^\/items\/\d+$/.test(url.pathname) && url.searchParams.get("list") === list);
  const itemPath = new URL(page.url()).pathname;
  await page.getByLabel("삭제 후 물건 상태").selectOption("LISTED");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "결과 기록 삭제" }).click();
  await expect(page).toHaveURL(url => url.pathname === itemPath && url.hash === "#result" && url.searchParams.get("list") === list);
  await expect(page.getByTestId("result-summary")).toHaveCount(0);
  await page.getByRole("link", { name: "← 보던 목록", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === "/" && url.searchParams.toString() === list);
  await expect(page.getByRole("link", { name })).toHaveCount(0);
  await page.goto(`/?${new URLSearchParams({ q: name, status: "LISTED" })}`);
  await expect(page.getByRole("link", { name })).toBeVisible();
});
