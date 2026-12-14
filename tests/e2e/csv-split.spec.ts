import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { parseCsv } from "../../src/lib/domain/csv";

async function downloadPart(page: Page, link: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const path = await download.path();
  if (!path) throw new Error("나눈 파일을 내려받지 못했습니다.");
  return { name: download.suggestedFilename(), mimeType: "text/csv", buffer: await readFile(path) };
}

function trackSubmissions(page: Page) {
  const posts: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST") posts.push(request.url());
  });
  return posts;
}

test("가져올 수 없는 열이 있으면 분할 전에 열 이름을 알려 준다", async ({ page }) => {
  await page.goto("/items/import");
  const posts = trackSubmissions(page);
  const csv = "category,name,condition,puchase_amount\n" + "BOOK,도서,GOOD,5000\n".repeat(501);
  await page.getByLabel("CSV 파일").setInputFiles({ name: "열 확인.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "CSV 나누기" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "puchase_amount" })).toBeVisible();
  await expect(page.getByRole("region", { name: "나눈 CSV" })).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("물건 501개를 서버 전송 없이 나누고, 내려받은 마지막 파일만 확인해 등록한다", async ({ page }) => {
  await page.goto("/items/import");
  const posts = trackSubmissions(page);
  const file = page.getByLabel("CSV 파일");
  const header = "\uFEFFcategory,name,condition,memo\r\n";
  const rows = Array.from({ length: 501 }, (_, index) =>
    'BOOK,나눠 받을 도서 ' + (index + 1) + ',GOOD,"첫째 줄, ""부록""\r\n둘째 줄"\r\n');
  await file.setInputFiles({ name: "도서.csv", mimeType: "text/csv", buffer: Buffer.from(header + rows.join("")) });
  await page.getByRole("button", { name: "CSV 나누기" }).click();
  const parts = page.getByRole("region", { name: "나눈 CSV" });
  await expect(parts.getByRole("listitem")).toHaveText([/500행$/, /· 1행$/]);
  const first = await downloadPart(page, parts.getByRole("link").first());
  const last = await downloadPart(page, parts.getByRole("link").last());
  expect([first.name, last.name]).toEqual(["도서-part-001.csv", "도서-part-002.csv"]);
  expect(first.buffer.toString()).toBe(header + rows.slice(0, 500).join(""));
  expect(last.buffer.toString()).toBe(header + rows[500]);
  expect(posts).toEqual([]);

  await file.setInputFiles(last);
  await expect(parts).toHaveCount(0);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  await expect(preview).toContainText("가져올 행 1개 · 건너뛸 행 0개");
  await expect(preview).toContainText("나눠 받을 도서 501");
  await preview.getByRole("button", { name: "확인 후 가져오기" }).click();
  await expect(page.getByText("물건 1개를 등록했습니다.")).toBeVisible();
  const exported = await page.request.get("/api/export/items?mode=real");
  const [columns = [], ...saved] = parseCsv(await exported.text());
  expect(saved.map(row => row[columns.indexOf("name")]).filter(name => name?.startsWith("나눠 받을 도서")))
    .toEqual(["나눠 받을 도서 501"]);
});

test("1MB 넘는 가격 파일은 나눈 뒤에만 가져오고, 파일 교체 시 이전 링크를 지운다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("대용량 가격 CSV 기기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  await page.getByText("CSV로 한꺼번에 가져오기").click();
  const posts = trackSubmissions(page);
  const file = page.getByLabel("CSV 파일");
  const header = "price_type,amount,source_name,checked_date,memo\n";
  const rows = Array.from({ length: 400 }, (_, i) => "ASKING," + (5000 + i) + ",분할 장터,2024-01-04," + "한".repeat(900) + "\n");
  const data = { name: "prices.csv", mimeType: "text/csv", buffer: Buffer.from(header + rows.join("")) };
  await file.setInputFiles(data);
  await expect(page.getByRole("alert").filter({ hasText: "1MB" })).toBeVisible();
  await expect(page.getByRole("button", { name: "가져오기", exact: true })).toHaveCount(0);
  const split = page.getByRole("button", { name: "CSV 나누기" });
  await split.click();
  const links = page.getByRole("region", { name: "나눈 CSV" }).getByRole("link");
  await expect(links).toHaveCount(2);
  const first = await downloadPart(page, links.first());
  const last = await downloadPart(page, links.last());
  for (const part of [first, last]) {
    expect(part.buffer.length).toBeLessThanOrEqual(1_000_000);
    expect(part.buffer.toString().startsWith(header)).toBe(true);
  }
  expect(Buffer.concat([first.buffer, last.buffer.subarray(header.length)]).equals(data.buffer)).toBe(true);
  await file.setInputFiles({ ...data, buffer: Buffer.concat([data.buffer, Buffer.from([0xff])]) });
  await expect(links).toHaveCount(0);
  await split.click();
  await expect(page.getByRole("alert").filter({ hasText: "UTF-8" })).toBeVisible();
  await expect(links).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("같은 가격 2,000행을 나눠 같은 줄을 각각 저장하고 이름을 바꿔도 두 파일의 등록 이력을 구분한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("같은 가격 분할 확인");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const id = Number(new URL(page.url()).pathname.split("/").pop());
  await page.getByText("CSV로 한꺼번에 가져오기").click();
  const file = page.getByLabel("CSV 파일");
  const csv = "price_type,amount,source_name,checked_date,memo\n" + 'ASKING,12100,분할 장터,2024-01-04,"첫째 줄\n둘째 줄"\n'.repeat(2000);
  await file.setInputFiles({ name: "가격.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "CSV 나누기" }).click();
  const links = page.getByRole("region", { name: "나눈 CSV" }).getByRole("link");
  await expect(links).toHaveCount(2);
  const parts = [await downloadPart(page, links.first()), await downloadPart(page, links.last())];
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  const line = preview.getByRole("checkbox", { name: "4행 가져오기", exact: true });
  // 접힌 목록의 체크 상태까지 확인한다.
  const selected = preview.locator('input[name="selectedLine"]:checked');
  for (const part of parts) {
    await file.setInputFiles(part);
    await page.getByRole("button", { name: "미리보기", exact: true }).click();
    await expect(selected).toHaveCount(1000);
    await preview.getByRole("button", { name: "전체 해제" }).click();
    await line.check();
    await preview.getByRole("button", { name: "확인 후 가져오기" }).click();
    await expect(page.getByText("1건을 가져왔습니다. 선택하지 않은 999행은 등록하지 않았습니다.")).toBeVisible();
  }
  for (const part of parts) {
    await file.setInputFiles({ ...part, name: "이름 변경-" + part.name });
    await page.getByRole("button", { name: "가져오기", exact: true }).click();
    await expect(preview.locator("li").filter({ hasText: "이미 가져온 행" })).toHaveCount(1);
    await expect(line).not.toBeChecked();
    await expect(selected).toHaveCount(999);
  }
  const data: import("../../src/lib/domain/full-export").FullExport = await (await page.request.get("/api/export/all")).json();
  expect(data.items.find(item => item.id === id)?.prices.map(price => price.amount)).toEqual([12100, 12100]);
});
