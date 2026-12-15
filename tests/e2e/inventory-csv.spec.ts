import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { parseCsv } from "../../src/lib/domain/csv";

test("물건 CSV는 잘못되거나 중복된 목록 조건을 전체 목록으로 확대하지 않는다", async ({ request }) => {
  const visible = "scope=visible&mode=real";
  for (const query of [
    "scope=visble&category=BOOK", "category=BOOK", "q=게임", "sort=name",
    `${visible}&scope=visible`, `${visible}&q=책&q=게임`,
    ...["category=BOOK", "status=OWNED", "step=ADD_PRICES", "sort=updated"].map(param => `${visible}&${param}&${param}`),
    ...["category", "status", "step", "sort"].map(key => `${visible}&${key}=invalid`),
  ]) {
    const response = await request.get(`/api/export/items?${query}`, { maxRedirects: 0 });
    expect(response.status(), query).toBe(400);
    expect(response.headers()["content-disposition"], query).toBeUndefined();
  }
  const valid = await request.get(`/api/export/items?${visible}&sort=updated`);
  expect(valid.status()).toBe(200);
  expect(valid.headers()["content-disposition"]).toContain("items-view-");
});

async function downloadItems(page: Page, link: Locator) {
  const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const path = await file.path();
  if (!path) throw new Error("물건 CSV를 내려받지 못했습니다.");
  const [headers = [], ...rows] = parseCsv(await readFile(path, "utf8"));
  expect(headers).toEqual(expect.arrayContaining(["name", "category", "status", "is_demo"]));
  return {
    filename: file.suggestedFilename(),
    headers,
    rows,
    names: rows.map(row => row[headers.indexOf("name")]),
  };
}

test("검색·카테고리·상태·할 일·정렬에 맞춰 목록을 내려받고 전체 CSV는 등록순으로 받는다", async ({ page }) => {
  const query = "내보낼 선반 %_오전";
  const last = "목록 검증 하, 개정판";
  const first = "목록 검증 가";
  const priced = "목록 검증 가격이 있는 책";
  const consoleName = "목록 검증 게임기";
  const listed = "목록 검증 판매 중인 책";
  const other = "목록 검증 다른 선반";
  const trashed = "목록 검증 휴지통 도서";
  const csv = [
    "category,name,condition,status,memo",
    `BOOK,"${last}",GOOD,OWNED,${query}`,
    `BOOK,${first},GOOD,OWNED,${query}`,
    `BOOK,${priced},GOOD,OWNED,${query}`,
    `CONSOLE,${consoleName},GOOD,OWNED,${query}`,
    `BOOK,${listed},GOOD,LISTED,${query}`,
    `BOOK,${other},GOOD,OWNED,내보낼 선반 다른오전`,
    `BOOK,${trashed},GOOD,OWNED,${query}`,
  ].join("\n");
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({ name: "inventory.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 7개를 등록했습니다.")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: new RegExp(priced) }).click();
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#amount").fill("8000");
  await page.locator("#sourceName").fill("목록 검증 서점");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  await expect(page.getByTestId("group-ASKING")).toContainText("목록 검증 서점");
  await page.goto("/");
  await page.getByRole("link", { name: new RegExp(trashed) }).click();
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: "물건 삭제" }).click();
  await expect(page.getByTestId("trashed-notice")).toBeVisible();

  const search = page.getByRole("search");
  await search.getByLabel("검색").fill(query);
  await search.getByLabel("카테고리").selectOption("BOOK");
  await search.getByLabel("판매 상태").selectOption("OWNED");
  await search.getByLabel("정렬").selectOption("name");
  await search.getByRole("button", { name: "찾기" }).click();
  await page.getByTestId("step-filter").getByRole("link", { name: "가격 자료 넣기 2" }).click();
  const visibleNames = page.getByRole("listitem").locator('a[href^="/items/"] p.font-semibold');
  await expect(visibleNames).toHaveText([first, last]);
  const current = page.getByRole("link", { name: "현재 목록 CSV 받기" });
  const filtered = await downloadItems(page, current);
  expect(filtered.names).toEqual(await visibleNames.allTextContents());
  expect(filtered.filename).toMatch(/^items-view-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(filtered.rows.every(row => row[filtered.headers.indexOf("memo")] === query)).toBe(true);

  await search.getByLabel("검색").fill("판매목록에 존재하지 않는 선반");
  await search.getByRole("button", { name: "찾기" }).click();
  await expect(page.getByText("조건에 맞는 물건이 없습니다.")).toBeVisible();
  const empty = await downloadItems(page, current);
  expect(empty.headers).toEqual(filtered.headers);
  expect(empty.rows).toEqual([]);

  await page.getByRole("link", { name: "전체 물건 보기" }).click();
  await expect(current).toHaveAttribute("href", "/api/export/items?scope=visible&mode=real");
  const defaultView = await downloadItems(page, current);
  expect(defaultView.names).toEqual(await visibleNames.allTextContents());
  await page.getByRole("link", { name: "CSV로 한꺼번에 등록" }).click();
  const all = page.getByRole("link", { name: "지금 등록된 물건 목록을 CSV로 받기" });
  await expect(all).toHaveAttribute("href", "/api/export/items?mode=real");
  const full = await downloadItems(page, all);
  expect(full.filename).toMatch(/^items-\d{4}-\d{2}-\d{2}\.csv$/);
  const registrationOrder = [last, first, priced, consoleName, listed, other];
  expect(full.names.filter(name => name?.startsWith("목록 검증"))).toEqual(registrationOrder);
  expect(full.names).not.toContain(trashed);
});

test("다른 탭에서 데모를 나가면 이전 화면은 파일을 내려받지 않고 현재 모드의 검색 결과를 보여 준다", async ({ page, context }) => {
  const q = "CSV 모드 구분 게임기";
  const current = page.getByRole("link", { name: "현재 목록 CSV 받기" });
  for (const mode of ["실제", "데모"]) {
    if (mode === "데모") {
      await page.getByRole("button", { name: /데모 보기/ }).click();
      await expect(page.getByRole("heading", { name: "내 물건 (데모)" })).toBeVisible();
    }
    await page.goto("/items/new");
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#name").fill(`${q} ${mode}`);
    await page.locator("#condition").selectOption("GOOD");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
  }
  await page.goto(`/?${new URLSearchParams({ q })}`);
  const demo = await downloadItems(page, current);
  expect(demo.names).toEqual([`${q} 데모`]);
  expect(demo.rows[0]?.[demo.headers.indexOf("is_demo")]).toBe("true");
  expect(demo.filename).toMatch(/^DEMO-items-view-/);

  const otherTab = await context.newPage();
  await otherTab.goto("/");
  await otherTab.getByRole("button", { name: "실제 사용으로 돌아가기" }).click();
  await expect(otherTab.getByRole("heading", { name: "내 물건", exact: true })).toBeVisible();
  await expect(current).toHaveAttribute("href", /mode=demo/);
  const staleDownloads: string[] = [];
  page.on("download", download => staleDownloads.push(download.suggestedFilename()));
  await current.click();
  await expect(page.getByTestId("inventory-export-mode-changed")).toHaveRole("alert");
  await expect(page.getByLabel("검색", { exact: true })).toHaveValue(q);
  await expect(page.getByRole("link", { name: new RegExp(`${q} 실제`) })).toBeVisible();
  await expect(current).toHaveAttribute("href", /mode=real/);
  expect(staleDownloads).toEqual([]);
  const real = await downloadItems(page, current);
  expect(real.names).toEqual([`${q} 실제`]);
  expect(real.rows[0]?.[real.headers.indexOf("is_demo")]).toBe("false");
  expect(real.filename).toMatch(/^items-view-/);
});

for (const format of ["json", "csv"] as const) {
  test(`다른 탭에서 바뀐 모드를 확인한 뒤 전체 ${format.toUpperCase()} 파일을 받는다`, async ({ page, context }) => {
    const personalName = `전체 ${format} 개인 물건`;
    await page.goto("/items/new");
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#name").fill(personalName);
    await page.locator("#condition").selectOption("GOOD");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
    await page.getByRole("button", { name: /데모 보기/ }).click();
    await expect(page.getByRole("heading", { name: "내 물건 (데모)" })).toBeVisible();
    await page.goto("/items/import");
    const json = format === "json";
    const link = page.getByRole("link", { name: json ? "읽을 수 있는 전체 내보내기(.json) 받기" : "지금 등록된 물건 목록을 CSV로 받기" });
    const endpoint = json ? "/api/export/all" : "/api/export/items";
    await expect(link).toHaveAttribute("href", endpoint + "?mode=demo");

    const other = await context.newPage();
    await other.goto("/");
    await other.getByRole("button", { name: "실제 사용으로 돌아가기" }).click();
    await expect(other.getByRole("heading", { name: "내 물건", exact: true })).toBeVisible();
    const downloads: string[] = [];
    page.on("download", file => downloads.push(file.suggestedFilename()));
    await link.click();
    await expect(page.getByRole("alert").filter({ hasText: "모드가 바뀌어" })).toBeVisible();
    await expect(link).toHaveAttribute("href", endpoint + "?mode=real");
    expect(downloads).toEqual([]);

    const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(file.suggestedFilename()).toMatch(json ? /^resale-export-.*\.json$/ : /^items-.*\.csv$/);
    const path = await file.path();
    if (!path) throw new Error("전체 파일을 내려받지 못했습니다.");
    const data = await readFile(path, "utf8");
    expect(data).toContain(personalName);
    for (const badMode of ["mode=real&mode=demo", "mode=unknown"]) {
      const res = await page.request.get(`${endpoint}?${badMode}`, { maxRedirects: 0 });
      expect(res.status()).toBe(303);
      expect(res.headers()["content-disposition"]).toBeUndefined();
    }
    const direct = await page.request.get(endpoint);
    expect(direct.status()).toBe(200);
    expect(direct.headers()["content-disposition"]).toContain("attachment");
  });
}
