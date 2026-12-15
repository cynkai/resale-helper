import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { parseCsv } from "../../src/lib/domain/csv";

async function downloadCsv(page: Page, link: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const path = await download.path();
  if (!path) throw new Error("CSV 다운로드 파일이 없습니다.");
  const [headers = [], ...rows] = parseCsv(await readFile(path, "utf8"));
  expect(headers[0]).toBe("item_name");
  return {
    headers,
    rows,
    names: rows.map(row => row[0]),
    filename: download.suggestedFilename(),
  };
}

async function registerItem(page: Page, category: "BOOK" | "CONSOLE", name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption(category);
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
}

test("판매 결과 CSV는 잘못되거나 반복된 월 조건으로 파일을 내려주지 않는다", async ({ request }) => {
  // Given
  const queries = [
    "month=2020-13",
    "month=2020-2",
    "month=",
    "month=2020-02&month=2020-03",
    "month=2020-02&month=2020-02",
  ];

  // When
  const responses = await Promise.all(queries.map(query => request.get(`/api/export/results?${query}`)));

  // Then
  for (const response of responses) {
    expect(response.status()).toBe(400);
    expect(response.headers()["content-disposition"]).toBeUndefined();
    expect(response.headers()["content-type"]).not.toContain("text/csv");
  }
});

test("두 보고서 CSV의 물건 번호로 동명 물건을 각각 상세 화면에 연결할 수 있다", async ({ page }) => {
  const name = '보고서 동명, "게임기"';
  const paths: string[] = [];
  for (let i = 0; i < 2; i++) {
    await registerItem(page, "CONSOLE", name);
    paths.push(new URL(page.url()).pathname);
  }
  expect(paths[0]).not.toBe(paths[1]);

  async function checkRows(link: Locator) {
    const detailLinks = page.locator("tr").getByRole("link", { name, exact: true });
    await expect(detailLinks).toHaveCount(2);
    const visiblePaths = await detailLinks.evaluateAll(links => links.map(link => (link as HTMLAnchorElement).pathname));
    const file = await downloadCsv(page, link);
    const rows = file.rows.filter(row => row[0] === name);
    expect(file.headers.at(-1)).toBe("item_id");
    expect(rows.map(row => `/items/${row.at(-1)}`)).toEqual(visiblePaths);
    expect(rows[0]?.slice(0, -1)).toEqual(rows[1]?.slice(0, -1));
  }
  await page.goto("/triage?category=CONSOLE&verdict=UNDECIDED");
  await checkRows(page.getByRole("link", { name: "현재 조건으로 CSV 받기" }));

  for (const path of paths) {
    await page.goto(path);
    await page.locator("#result-channel").fill("동명 장터");
    await page.locator("#result-soldDate").fill("2011-08-15");
    await page.locator("#result-amount").fill("13000");
    await page.getByRole("button", { name: "판매 결과 저장" }).click();
    await expect(page.getByTestId("result-summary")).toBeVisible();
  }
  await page.goto("/results?month=2011-08");
  await checkRows(page.getByRole("link", { name: "이 기록을 CSV로 받기" }));
});

test("판단·카테고리를 함께 고르면 현재 조건의 CSV가 화면 순서를 따르고 전체 CSV와 건수는 유지된다", async ({ page }) => {
  const books = ["배분 도서 하, 개정판", '배분 도서 가 "2판"'];
  for (const name of books) await registerItem(page, "BOOK", name);
  const consoleName = "배분 보고서 게임기";
  await registerItem(page, "CONSOLE", consoleName);
  const buybackBook = "배분 보고서 매입 도서";
  await registerItem(page, "BOOK", buybackBook);
  for (const [method, amount] of [["BUYBACK", "12000"], ["DIRECT", "9000"]] as const) {
    const scenario = page.getByTestId(`scenario-${method}`);
    const prefix = method.toLowerCase();
    await scenario.locator(`#${prefix}-saleAmount`).fill(amount);
    for (const field of ["feeAmount", "shipping", "packing", "transport"]) {
      await scenario.locator(`#${prefix}-${field}`).fill("0");
    }
    await scenario.getByRole("button", { name: "금액·비용 저장" }).click();
    await expect(scenario.getByText("저장했습니다.")).toBeVisible();
  }

  await page.goto("/triage");
  const names = page.locator("tr[data-testid^='triage-']").getByRole("link");
  const allNames = await names.allTextContents();
  const globalCounts = await page.getByTestId("triage-counts").innerText();
  const filters = page.getByRole("navigation", { name: "배분 표 거르기" });
  await filters.getByRole("link", { name: /^판단 보류 \d+$/ }).click();
  await filters.getByRole("link", { name: "도서", exact: true }).click();
  const filtered = page.getByRole("link", { name: "현재 조건으로 CSV 받기" });
  await expect(filtered).toHaveAttribute("href", "/api/export/triage?verdict=UNDECIDED&category=BOOK&mode=real");
  const visible = await names.allTextContents();
  expect(visible.filter(name => books.includes(name))).toEqual(books);
  expect(visible).not.toContain(consoleName);
  expect(visible).not.toContain(buybackBook);
  await expect(page.getByTestId("triage-counts")).toHaveText(globalCounts, { useInnerText: true });
  await expect(page.getByTestId("triage-shown")).toContainText(`${allNames.length}개 중 ${visible.length}개`);

  const selection = await downloadCsv(page, filtered);
  expect(selection.names).toEqual(visible);
  expect(selection.rows.every(row => row[selection.headers.indexOf("is_demo")] === "false")).toBe(true);
  const full = page.getByRole("link", { name: "전체 배분 CSV 받기" });
  await expect(full).toHaveAttribute("href", "/api/export/triage?mode=real");
  expect((await downloadCsv(page, full)).names).toEqual(allNames);
  await filters.getByRole("link", { name: "모두 보기" }).click();
  await expect(filtered).toHaveCount(0);
  await expect(names).toHaveText(allNames);
});

test("데모 배분 CSV는 데모 물건만 담고 조건에 맞는 행이 없으면 머리글만 받는다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /데모 보기/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "데모 모드" })).toBeVisible();
  const filtered = page.getByRole("link", { name: "현재 조건으로 CSV 받기" });
  await page.goto("/triage?category=BOOK&verdict=UNDECIDED");
  const selection = await downloadCsv(page, filtered);
  expect(selection.filename).toMatch(/^DEMO-.*\.csv$/);
  expect(selection.names).toContain("(데모) 가상 전공서: 자료구조 입문");
  expect(selection.rows.every(row => row[selection.headers.indexOf("is_demo")] === "true")).toBe(true);

  await page.goto("/triage?category=BOOK&verdict=DIRECT");
  await expect(page.getByText("이 조건에 맞는 물건이 없습니다.")).toBeVisible();
  const empty = await downloadCsv(page, filtered);
  expect(empty.headers).toEqual(selection.headers);
  expect(empty.rows).toEqual([]);
  for (const params of ["category=UNKNOWN", "verdict=DIRECT&verdict=BUYBACK"]) {
    const response = await page.request.get(`/api/export/triage?${params}`);
    expect(response.status()).toBe(400);
    expect(response.headers()["content-disposition"]).toBeUndefined();
  }
});

test("판매 결과 CSV는 달별 화면과 날짜순이 같고 판매 기록이 없는 달은 전체 보기로 돌아갈 수 있다", async ({ page }) => {
  const older = "월별 보고서 앞 날짜";
  const newer = "월별 보고서 뒤 날짜";
  for (const [name, date] of [[older, "2020-02-03"], [newer, "2020-02-24"]] as const) {
    await registerItem(page, "CONSOLE", name);
    const prices = name === older
      ? [["2020-02-03", "16000"], ["2020-02-04", "11000"]] as const
      : [["2020-02-25", "18000"]] as const;
    const posted = page.getByTestId("posted-prices");
    for (const [postedDate, amount] of prices) {
      await posted.locator("#posted-postedDate").fill(postedDate);
      await posted.locator("#posted-amount").fill(amount);
      await posted.getByRole("button", { name: "올린 가격 기록" }).click();
      await expect(posted.getByText(postedDate, { exact: true })).toBeVisible();
    }
    await page.locator("#result-channel").fill("보고서 테스트");
    await page.locator("#result-soldDate").fill(date);
    await page.locator("#result-amount").fill("13000");
    if (name === older) {
      await page.getByText("실제 비용을 항목별로 적기 (선택)", { exact: true }).click();
      await page.locator("#result-feeActual").fill("0");
      await page.locator("#result-shippingActual").fill("1200");
    }
    await page.getByRole("button", { name: "판매 결과 저장" }).click();
    await expect(page.getByTestId("result-summary")).toBeVisible();
  }

  await page.goto("/results?month=2020-02");
  const byMonth = page.getByRole("link", { name: "이 기록을 CSV로 받기" });
  const reviews = page.locator("tr[data-testid^='review-']");
  const names = reviews.getByRole("link");
  await expect(names).toHaveText([newer, older]);
  await expect(reviews.filter({ hasText: older })).toContainText("처음 올린 가격 16,000원");
  await expect(reviews.filter({ hasText: older })).toContainText("처음 올린 날 판매");
  await expect(reviews.filter({ hasText: older })).not.toContainText("번 내림");
  await expect(reviews.filter({ hasText: newer })).not.toContainText("처음 올린 가격");
  await expect(page.getByTestId("posted-counts")).toContainText("올린 가격을 적어 둔 1건");
  const month = await downloadCsv(page, byMonth);
  expect(month.names).toEqual(await names.allTextContents());
  expect(month.filename).toMatch(/^results-2020-02-.*\.csv$/);
  const columns = ["item_name", "first_posted_price", "first_posted_date", "days_first_posted_to_sold"];
  expect(month.rows.map(row => columns.map(column => row[month.headers.indexOf(column)]))).toEqual([
    [newer, "", "", ""], [older, "16000", "2020-02-03", "0"],
  ]);
  const costs = ["cost_total", "actual_net", "fee_actual", "shipping_actual", "packing_actual", "transport_actual"];
  expect(month.rows.map(row => costs.map(column => row[month.headers.indexOf(column)]))).toEqual([
    ["", "", "", "", "", ""], ["", "", "0", "1200", "", ""],
  ]);

  await page.goto("/results?month=2020-03");
  await expect(page.getByText("2020-03에 기록한 판매 결과가 없습니다.")).toBeVisible();
  const filters = page.getByRole("navigation", { name: "판매한 달로 보기" });
  await expect(filters.getByRole("link", { name: "2020-03 0" })).toHaveAttribute("aria-current", "true");
  await expect(names).toHaveCount(0);
  await expect(byMonth).toHaveAttribute("href", "/api/export/results?month=2020-03&mode=real");
  const empty = await downloadCsv(page, byMonth);
  expect(empty.headers).toEqual(month.headers);
  expect(empty.rows).toEqual([]);
  await filters.getByRole("link", { name: /^전체 \d+$/ }).click();
  await expect(byMonth).toHaveAttribute("href", "/api/export/results?mode=real");
  expect(await names.allTextContents()).toEqual(expect.arrayContaining([newer, older]));
});

test("다른 탭에서 모드를 바꾸면 배분·판매 결과 CSV를 받기 전에 같은 조건의 보고서를 다시 확인한다", async ({ page, context }) => {
  const sale = "보고서 모드 확인용 판매 기록";
  await registerItem(page, "CONSOLE", sale);
  await page.locator("#result-channel").fill("직거래");
  await page.locator("#result-soldDate").fill("2011-07-04");
  await page.locator("#result-amount").fill("13000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toBeVisible();

  await page.goto("/triage?verdict=UNDECIDED&category=BOOK");
  const otherTab = await context.newPage();
  await otherTab.goto("/");
  await otherTab.getByRole("button", { name: /데모 보기/ }).click();
  await expect(otherTab.getByRole("heading", { name: "내 물건 (데모)" })).toBeVisible();
  const files: string[] = [];
  page.on("download", download => files.push(download.suggestedFilename()));
  const selected = page.getByRole("link", { name: "현재 조건으로 CSV 받기" });
  await selected.click();
  await expect(page.getByRole("alert").filter({ hasText: "사용 모드가 바뀌어" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "물건 배분 (데모)" })).toBeVisible();
  expect(files).toEqual([]);
  const shown = page.locator("tr[data-testid^='triage-']").getByRole("link");
  await expect(selected).toHaveAttribute("href", "/api/export/triage?verdict=UNDECIDED&category=BOOK&mode=demo");
  const demo = await downloadCsv(page, selected);
  expect(demo.names).toContain("(데모) 가상 전공서: 자료구조 입문");
  expect(demo.names).toEqual(await shown.allTextContents());

  await page.goto("/results?month=2011-07");
  await expect(page.getByRole("heading", { name: "판매 결과 돌아보기 (데모)" })).toBeVisible();
  await otherTab.getByRole("button", { name: "실제 사용으로 돌아가기" }).click();
  await expect(otherTab.getByRole("heading", { name: "내 물건", exact: true })).toBeVisible();
  const monthly = page.getByRole("link", { name: "이 기록을 CSV로 받기" });
  await monthly.click();
  await expect(page.getByRole("alert").filter({ hasText: "사용 모드가 바뀌어" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "판매 결과 돌아보기", exact: true })).toBeVisible();
  expect(files).toEqual([demo.filename]);
  await expect(monthly).toHaveAttribute("href", "/api/export/results?month=2011-07&mode=real");
  const real = await downloadCsv(page, monthly);
  expect(real.names).toEqual([sale]);
  expect(real.rows[0]?.[real.headers.indexOf("is_demo")]).toBe("false");
});
