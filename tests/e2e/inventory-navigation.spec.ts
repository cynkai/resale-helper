import { expect, test } from "@playwright/test";

test("가격 자료 추가의 취소·연속 저장·저장 후에도 가격 보기와 보던 할 일 목록을 유지한다", async ({ page }, testInfo) => {
  const query = "가격 흐름 & +";
  const name = "가격 흐름 가";
  const other = "가격 흐름 나";
  const csv = ["category,name,condition,status,memo", `CONSOLE,${name},GOOD,OWNED,${query}`, `CONSOLE,${other},GOOD,OWNED,${query}`].join("\n");
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({ name: "price-navigation.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 2개를 등록했습니다.")).toBeVisible();
  const filters = new URLSearchParams({ q: query, category: "CONSOLE", status: "OWNED", sort: "name", step: "ADD_PRICES" });
  await page.goto(`/?${filters}`);
  const card = page.getByRole("link", { name: new RegExp(name) });
  const href = await card.getAttribute("href");
  if (!href) throw new Error("물건 링크가 필요합니다.");
  const itemPath = new URL(href, page.url()).pathname;
  await page.getByTestId(`next-step-${itemPath.split("/").pop()}`).click();
  await expect(page).toHaveURL(url => url.pathname === `${itemPath}/prices/new` && url.searchParams.get("list") === filters.toString());
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === itemPath && url.hash === "#prices" && url.searchParams.get("list") === filters.toString());
  const context = new URLSearchParams({ list: filters.toString(), days: "all", sort: "amount_desc", hide: "excluded" });
  const detail = `${itemPath}?${context}#prices`;
  await page.goto(detail);
  const add = page.getByRole("link", { name: "가격 자료 추가", exact: true });
  await add.click();
  await expect(page.getByRole("link", { name: "취소", exact: true })).toHaveAttribute("href", detail);
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(detail);
  await add.click();
  await expect(page).toHaveURL(`${itemPath}/prices/new?${context}`);
  await page.locator("#amount").fill("12000");
  await page.locator("#sourceName").fill("목록 유지 장터");
  await page.getByRole("button", { name: "저장하고 하나 더 추가" }).click();
  await expect(page.getByTestId("saved-again")).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname === `${itemPath}/prices/new`
    && Array.from(context).every(([key, value]) => url.searchParams.get(key) === value));
  await expect(page.locator("#amount")).toHaveValue("");
  await page.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  await expect(page.locator("#amount")).toHaveAttribute("aria-invalid", "true");
  await page.locator("#amount").fill("13000");
  await page.getByRole("button", { name: "가격 자료 저장", exact: true }).click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByRole("link", { name: "전체 기간" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("link", { name: "금액 높은 순" })).toHaveAttribute("aria-current", "true");
  const nav = page.getByRole("navigation", { name: "보던 목록의 물건" });
  await expect(nav.getByRole("link", { name: "‹ 이전 물건" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "다음 물건 ›" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("price-saved-list-context.png"), fullPage: false });
  await nav.getByRole("link", { name: "← 보던 목록" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/" && url.searchParams.toString() === filters.toString());
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("link", { name: new RegExp(other) })).toBeVisible();
});

test("가격 추가 목록 문맥은 허용한 필터만 잇고 직접 연 링크는 평소대로 돌아간다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("가격 직접 이동 기기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  const raw = new URLSearchParams({ q: "  검증 + &  ", category: "INVALID", sort: "name", step: "ADD_PRICES", redirect: "https://example.com" });
  const canonical = new URLSearchParams({ q: "검증 + &", sort: "name", step: "ADD_PRICES" }).toString();
  await page.goto(`${itemPath}/prices/new?${new URLSearchParams({ list: raw.toString() })}`);
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === itemPath && url.searchParams.get("list") === canonical);
  await page.goto(`${itemPath}/prices/new?${new URLSearchParams({ list: raw.toString() })}`);
  await expect(page.getByRole("link", { name: "← 가격 직접 이동 기기" })).toHaveAttribute("href", `${itemPath}?${new URLSearchParams({ list: canonical })}#prices`);
  await page.locator('input[name="list"]').evaluate((input, value) => { if (input instanceof HTMLInputElement) input.value = value; }, raw.toString());
  await page.locator("#amount").fill("8000");
  await page.locator("#sourceName").fill("목록 검증 장터");
  await page.getByRole("button", { name: "저장하고 하나 더 추가" }).click();
  await expect(page.getByTestId("saved-again")).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname === `${itemPath}/prices/new` && url.searchParams.get("list") === canonical);
  await page.goto(`${itemPath}/prices/new?list=q%3Dfirst&list=q%3Dsecond&days=10&sort=bogus&hide=all`);
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === itemPath && !url.search && url.hash === "#prices");
  await page.goto(`${itemPath}/prices/new`);
  await page.locator("#amount").fill("9000");
  await page.locator("#sourceName").fill("직접 이동 장터");
  await page.getByRole("button", { name: "저장하고 하나 더 추가" }).click();
  await expect(page.getByTestId("saved-again")).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname === `${itemPath}/prices/new` && !url.searchParams.has("list"));
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === itemPath && !url.search && url.hash === "#prices");
});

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
  await expect(page).toHaveURL(url => /^\/items\/\d+$/.test(url.pathname) && url.searchParams.get("list") === "sort=updated");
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
  const sortByAmount = prices.getByRole("link", { name: "금액 높은 순" });
  await expect(sortByAmount).toHaveAttribute("href", /[?&]days=30(?:&|#|$)/);
  await sortByAmount.click();
  const hideExcluded = prices.getByRole("link", { name: "제외된 자료 숨기기" });
  await expect(hideExcluded).toHaveAttribute("href", /[?&]sort=amount_desc(?:&|#|$)/);
  await hideExcluded.click();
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
