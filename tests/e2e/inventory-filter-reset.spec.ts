import { expect, test } from "@playwright/test";

test("목록 초기화와 뒤로·앞으로 이동이 검색 칸과 표시 목록·CSV 조건을 함께 갱신한다", async ({ page }) => {
  const query = "검색 초기화 검증";
  const consoleName = `${query} 게임기`;
  const bookName = `${query} 도서`;
  const csv = [
    "category,name,condition,status",
    `CONSOLE,${consoleName},GOOD,OWNED`,
    `BOOK,${bookName},GOOD,LISTED`,
  ].join("\n");
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({ name: "filter-reset.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 2개를 등록했습니다.", { exact: true })).toBeVisible();
  await page.goto("/");
  const search = page.getByRole("search");
  const queryField = search.getByLabel("검색", { exact: true });
  const categoryField = search.getByLabel("카테고리");
  const statusField = search.getByLabel("판매 상태");
  const sortField = search.getByLabel("정렬");
  const expectFilters = async (q: string, category: string, status: string, sort: string) => {
    await expect(queryField).toHaveValue(q);
    await expect(categoryField).toHaveValue(category);
    await expect(statusField).toHaveValue(status);
    await expect(sortField).toHaveValue(sort);
  };
  const consoleCard = page.getByRole("link", { name: new RegExp(consoleName) });
  const bookCard = page.getByRole("link", { name: new RegExp(bookName) });
  const exportLink = page.getByRole("link", { name: "현재 목록 CSV 받기" });
  await queryField.fill(query);
  await categoryField.selectOption("CONSOLE");
  await statusField.selectOption("OWNED");
  await sortField.selectOption("name");
  await search.getByRole("button", { name: "찾기" }).click();
  await expect(consoleCard).toBeVisible();
  await expect(bookCard).toHaveCount(0);
  const appliedUrl = page.url();
  const appliedCsv = `/api/export/items?scope=visible&mode=real&${new URLSearchParams({ q: query, category: "CONSOLE", status: "OWNED", sort: "name" })}`;
  await expect(exportLink).toHaveAttribute("href", appliedCsv);

  await queryField.fill("아직 적용하지 않은 검색어");
  await categoryField.selectOption("BOOK");
  await search.getByRole("link", { name: "초기화", exact: true }).click();

  await expect(page).toHaveURL(url => url.pathname === "/" && url.search === "");
  await expectFilters("", "", "", "updated");
  await expect(consoleCard).toBeVisible();
  await expect(bookCard).toBeVisible();
  await expect(exportLink).toHaveAttribute("href", "/api/export/items?scope=visible&mode=real");

  await page.goBack();
  await expect(page).toHaveURL(appliedUrl);
  await expectFilters(query, "CONSOLE", "OWNED", "name");
  await expect(consoleCard).toBeVisible();
  await expect(bookCard).toHaveCount(0);
  await expect(exportLink).toHaveAttribute("href", appliedCsv);

  await page.goForward();
  await expect(page).toHaveURL(url => url.pathname === "/" && url.search === "");
  await expectFilters("", "", "", "updated");
  await expect(bookCard).toBeVisible();
});

test("할 일 조건만 바꿔도 검색 칸은 새 목록에 적용된 조건을 표시한다", async ({ page }) => {
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({
    name: "filter-step.csv", mimeType: "text/csv",
    buffer: Buffer.from("category,name,condition,status\nCONSOLE,할 일 필터 검증,GOOD,OWNED"),
  });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 1개를 등록했습니다.", { exact: true })).toBeVisible();
  const filters = new URLSearchParams({ q: "할 일 필터 검증", category: "CONSOLE", status: "OWNED", sort: "name" });
  await page.goto(`/?${filters}`);
  const search = page.getByRole("search");
  await search.getByLabel("검색", { exact: true }).fill("작성 중인 검색어");
  await search.getByLabel("카테고리").selectOption("BOOK");

  await page.getByRole("navigation", { name: "다음에 할 일로 보기" }).getByRole("link", { name: "가격 자료 넣기 1", exact: true }).click();

  filters.set("step", "ADD_PRICES");
  await expect(page).toHaveURL(url => url.searchParams.toString() === filters.toString());
  await expect(search.getByLabel("검색", { exact: true })).toHaveValue("할 일 필터 검증");
  await expect(search.getByLabel("카테고리")).toHaveValue("CONSOLE");
  await expect(page.getByRole("link", { name: "현재 목록 CSV 받기" })).toHaveAttribute("href", `/api/export/items?scope=visible&mode=real&${filters}`);
});
