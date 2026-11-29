import { expect, test } from "@playwright/test";

test("검색한 목록 순서로 물건을 넘겨 보고 가격 표시 조건을 바꾼 뒤에도 보던 목록으로 돌아간다", async ({ page }) => {
  const query = "순서 확인 & +";
  const first = "목록 이동 가";
  const middle = "목록 이동 나";
  const last = "목록 이동 다";
  const csv = [
    "category,name,condition,status,memo",
    `BOOK,${last},GOOD,SOLD,${query}`,
    `BOOK,${middle},GOOD,SOLD,${query}`,
    `BOOK,목록 이동 제외,GOOD,OWNED,${query}`,
    `BOOK,${first},GOOD,SOLD,${query}`,
  ].join("\n");
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({ name: "navigation.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 4개를 등록했습니다.")).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: new RegExp(middle) }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#amount").fill("12000");
  await page.locator("#sourceName").fill("목록 확인 장터");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  await page.getByRole("button", { name: /목록 확인 장터.*비교에서 빼기/ }).click();
  await expect(page.getByRole("button", { name: /목록 확인 장터.*다시 포함/ })).toBeVisible();

  const filters = new URLSearchParams({ q: query, category: "BOOK", status: "SOLD", sort: "name", step: "RECORD_RESULT" });
  const listPath = `/?${filters}`;
  await page.goto(listPath);
  const card = page.getByRole("link", { name: new RegExp(middle) });
  await card.click();
  const nav = page.getByRole("navigation", { name: "보던 목록의 물건" });
  const back = nav.getByRole("link", { name: "← 보던 목록" });
  const previous = nav.getByRole("link", { name: "‹ 이전 물건" });
  const next = nav.getByRole("link", { name: "다음 물건 ›" });
  await expect(previous).toHaveAttribute("title", first);
  await expect(next).toHaveAttribute("title", last);
  const prices = page.locator("#prices");
  await prices.getByRole("link", { name: "최근 30일" }).click();
  await prices.getByRole("link", { name: "금액 높은 순" }).click();
  await prices.getByRole("link", { name: "제외된 자료 숨기기" }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("list") === filters.toString()
    && url.searchParams.get("days") === "30" && url.searchParams.get("sort") === "amount_desc"
    && url.searchParams.get("hide") === "excluded");
  await page.locator("#listing").getByRole("link", { name: "실수령액 계산 확인" }).click();
  await expect(page).toHaveURL(url => url.hash === "#net" && url.searchParams.get("list") === filters.toString()
    && url.searchParams.get("sort") === "amount_desc");

  await next.click();
  await expect(page.getByRole("heading", { name: last, exact: true })).toBeVisible();
  await expect(next).toHaveCount(0);
  await previous.click();
  await expect(page.getByRole("heading", { name: middle, exact: true })).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(url => url.pathname === "/" && url.searchParams.toString() === filters.toString());
  await expect(card).toBeVisible();

  await page.getByTestId(`next-step-${itemPath.split("/").pop()}`).click();
  await expect(page).toHaveURL(url => url.hash === "#result" && url.searchParams.get("list") === filters.toString());
  await page.getByTestId("set-status-OWNED").click();
  await expect(previous).toHaveCount(0);
  await expect(next).toHaveCount(0);
  await back.click();
  await expect(card).toHaveCount(0);

  await page.goto(itemPath);
  await expect(page.getByTestId("item-nav").getByRole("link", { name: "← 내 물건" })).toHaveAttribute("href", "/");
});
