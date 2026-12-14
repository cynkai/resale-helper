import { expect, test, type Page } from "@playwright/test";
import { parseCsv } from "../../src/lib/domain/csv";

function selectCsv(page: Page, csv: string) {
  return page.getByLabel("CSV 파일").setInputFiles({
    name: "가져올 목록.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
}

async function readExport(page: Page, path: string) {
  const response = await page.request.get(path);
  expect(response.ok()).toBe(true);
  const [headers = [], ...rows] = parseCsv(await response.text());
  return rows.map(row => Object.fromEntries(headers.map((key, index) => [key, row[index]])));
}

async function registerConsole(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
}

const comparisonCsv = [
  "price_type,amount,source_name,checked_date,external_id,product_identifier,components,components_match",
  "ASKING,19000,대조 장터,2024-01-04,QA-1,ABC-7,본체와 충전기,YES",
  "ASKING,23500,대조 장터,2024-01-04,QA-2,ABC-7,본체와 케이스,NO",
].join("\n");

test("여러 줄 메모가 있는 목록에서 접힌 행까지 전체 해제하고 체크한 물건만 가져온다", async ({ page }) => {
  const prefix = "선택 보관 도서 ";
  const csv = ["category,name,condition,memo", 'BOOK,' + prefix + '첫째,GOOD,"메모\n둘째 줄"', "BOOK,잘못된 상태,BAD,",
    ...Array.from({ length: 21 }, (_, i) => "BOOK," + prefix + (i + 1) + ",GOOD,")].join("\n");
  await page.goto("/items/import");
  await selectCsv(page, csv);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  const confirm = preview.getByRole("button", { name: "확인 후 가져오기" });
  await expect(preview).toContainText("가져올 행 22개 · 건너뛸 행 1개");
  await preview.getByRole("button", { name: "전체 해제" }).click();
  await expect(confirm).toBeDisabled();
  await preview.getByText("나머지 3개 행 보기").click();
  await expect(preview.getByRole("checkbox")).toHaveCount(22);
  await expect(preview.getByRole("checkbox", { name: "25행 가져오기" })).not.toBeChecked();
  await preview.getByRole("button", { name: "전체 선택" }).click();
  await expect(preview.getByRole("checkbox", { checked: true })).toHaveCount(22);
  await preview.getByRole("button", { name: "전체 해제" }).click();
  await preview.getByRole("checkbox", { name: "25행 가져오기" }).check();
  await preview.getByRole("checkbox", { name: "2행 가져오기", exact: true }).check();
  await expect(preview).toContainText("가져올 행 2개 · 건너뛸 행 1개 · 선택 해제 20개");
  await confirm.click();
  await expect(page.getByText(/물건 2개를 등록했고, 1행은 건너뛰었습니다. 선택하지 않은 20행/)).toBeVisible();
  expect((await readExport(page, "/api/export/items")).map(row => row.name).filter(name => name?.startsWith(prefix)))
    .toEqual([prefix + "첫째", prefix + "21"]);
});

for (const javaScriptEnabled of [true, false]) {
  test("물건 정보가 바뀌면 가격 CSV에서 선택한 행만 재확인한다 (JS " + javaScriptEnabled + ")", async ({ page, browser }) => {
    await registerConsole(page, "가격 체크 대상 " + javaScriptEnabled);
    const url = page.url();
    const exportPath = "/api/export/prices?itemId=" + url.split("/").at(-1);
    const importer = await browser.newPage({ javaScriptEnabled });
    try {
      await importer.goto(url);
      await importer.getByText("CSV로 한꺼번에 가져오기").click();
      await selectCsv(importer, comparisonCsv);
      await importer.getByRole("button", { name: "미리보기", exact: true }).click();
      const preview = importer.getByRole("region", { name: "CSV 미리보기" });
      const first = preview.getByRole("checkbox", { name: "2행 가져오기" });
      const second = preview.getByRole("checkbox", { name: "3행 가져오기" });
      const confirm = preview.getByRole("button", { name: "확인 후 가져오기" });
      await first.uncheck();
      await editComponents(page, url, "본체와 케이스");
      if (!javaScriptEnabled) await selectCsv(importer, comparisonCsv);
      await confirm.click();
      await expect(importer.getByText(/물건 정보가 바뀌어 저장하지 않았습니다/)).toBeVisible();
      await expect(first).not.toBeChecked();
      await expect(second).toBeChecked();
      expect(await readExport(page, exportPath)).toEqual([]);
      if (!javaScriptEnabled) await selectCsv(importer, comparisonCsv);
      await confirm.click();
      await expect(importer.getByText(/1건을 가져왔습니다. 선택하지 않은 1행/)).toBeVisible();
      expect((await readExport(page, exportPath)).map(row => row.external_id)).toEqual(["QA-2"]);
    } finally {
      await importer.close();
    }
  });
}

async function editComponents(page: Page, url: string, components: string) {
  await page.goto(url + "/edit");
  await page.locator("#components").fill(components);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(url);
}

test("선택한 행 저장 중에는 체크를 잠그고 전송이 끊긴 뒤에도 선택을 보존한다", async ({ page }) => {
  const prefix = "CSV 선택 재시도 ";
  await page.goto("/items/import");
  await selectCsv(page, ["category,name,condition", "BOOK," + prefix + "보류,GOOD", "BOOK," + prefix + "확정,GOOD"].join("\n"));
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  const first = preview.getByRole("checkbox", { name: "2행 가져오기" });
  const second = preview.getByRole("checkbox", { name: "3행 가져오기" });
  const confirm = preview.getByRole("button", { name: "확인 후 가져오기" });
  await first.uncheck();
  const release = Promise.withResolvers<void>();
  await page.route(page.url(), async route => {
    if (route.request().method() !== "POST") return route.continue();
    await release.promise;
    await route.abort();
  });
  try {
    await confirm.click();
    await expect(first).toBeDisabled();
    await expect(second).toBeDisabled();
    await expect(preview.getByRole("button", { name: "전체 선택" })).toBeDisabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(page.getByText(/가져오기 결과를 확인할 수 없습니다/)).toBeVisible();
  await expect(first).not.toBeChecked();
  await expect(second).toBeChecked();
  const saved = async () => (await readExport(page, "/api/export/items")).map(row => row.name).filter(name => name?.startsWith(prefix));
  expect(await saved()).toEqual([]);
  await confirm.click();
  await expect(page.getByText(/물건 1개를 등록했습니다. 선택하지 않은 1행/)).toBeVisible();
  expect(await saved()).toEqual([prefix + "확정"]);
});

test("가격 CSV 미리보기 뒤 구성품이 두 번 바뀌어도 마지막 확인 전에 저장하지 않는다", async ({ page, context }) => {
  await registerConsole(page, "구성 확인용 게임기");
  const url = page.url();
  const exportPath = "/api/export/prices?itemId=" + url.split("/").at(-1);
  await page.getByText("CSV로 한꺼번에 가져오기").click();
  await selectCsv(page, comparisonCsv);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  const confirm = preview.getByRole("button", { name: "확인 후 가져오기" });
  await expect(preview.getByRole("listitem")).toHaveText([/ABC-7.*본체와 충전기.*구성 같음/s, /ABC-7.*본체와 케이스.*구성 다름/s]);
  const other = await context.newPage();
  for (const components of ["본체만 있음", "본체와 충전기"]) {
    await editComponents(other, url, components);
    await confirm.click();
    await expect(page.getByText(/물건 정보가 바뀌어 저장하지 않았습니다/)).toBeVisible();
    await expect(preview.getByTestId("price-target").getByText("구성품 " + components)).toBeVisible();
    await expect(page.getByLabel("CSV 파일")).toHaveValue(/가져올 목록\.csv$/);
    expect(await readExport(page, exportPath)).toEqual([]);
  }
  await confirm.click();
  await expect(page.getByText("2건을 가져왔습니다.")).toBeVisible();
  expect((await readExport(page, exportPath)).map(row => [row.external_id, row.components_match]))
    .toEqual([["QA-1", "YES"], ["QA-2", "NO"]]);
});

for (const javaScriptEnabled of [true, false]) {
  test(`가격 CSV 바로 가져오기도 물건이 바뀌면 새 확인을 받는다 (JS ${javaScriptEnabled})`, async ({ page, browser }) => {
    await registerConsole(page, `CSV 바로 가져오기 ${javaScriptEnabled}`);
    const url = page.url();
    const exportPath = "/api/export/prices?itemId=" + url.split("/").at(-1);
    const importer = await browser.newPage({ javaScriptEnabled });
    try {
      await importer.goto(url);
      await importer.getByText("CSV로 한꺼번에 가져오기").click();
      await selectCsv(importer, comparisonCsv);
      await editComponents(page, url, "본체와 충전기");
      await importer.getByRole("button", { name: "가져오기", exact: true }).click();
      const preview = importer.getByRole("region", { name: "CSV 미리보기" });
      await expect(preview.getByTestId("price-target")).toContainText("본체와 충전기");
      await expect(importer.getByText(/물건 정보가 바뀌어 저장하지 않았습니다/)).toBeVisible();
      expect(await readExport(page, exportPath)).toEqual([]);
      if (!javaScriptEnabled) await selectCsv(importer, comparisonCsv);
      await preview.getByRole("button", { name: "확인 후 가져오기" }).click();
      await expect(importer.getByText("2건을 가져왔습니다.")).toBeVisible();
      expect(await readExport(page, exportPath)).toHaveLength(2);
    } finally {
      await importer.close();
    }
  });
}

test("한글 CSV가 깨져 있으면 등록을 중단하고 UTF-8로 다시 선택한 물건만 저장한다", async ({ page }) => {
  const prefix = "CSV 인코딩 검증";
  const header = "category,name,condition\n";
  const file = page.getByLabel("CSV 파일");
  await page.goto("/items/import");
  await file.setInputFiles({
    name: "목록.csv", mimeType: "text/csv",
    buffer: Buffer.concat([Buffer.from(`${header}BOOK,${prefix} `), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]), Buffer.from(",GOOD")]),
  });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "UTF-8" })).toBeVisible();
  expect((await readExport(page, "/api/export/items")).filter(row => row.name?.startsWith(prefix))).toEqual([]);

  const validName = `${prefix} 한글`;
  await selectCsv(page, `\uFEFF${header}BOOK,${validName},GOOD`);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect(page.getByRole("region", { name: "CSV 미리보기" })).toContainText(validName);
  await page.getByRole("button", { name: "확인 후 가져오기" }).click();
  await expect(page.getByText("물건 1개를 등록했습니다.")).toBeVisible();
  expect((await readExport(page, "/api/export/items")).filter(row => row.name?.startsWith(prefix)))
    .toEqual([expect.objectContaining({ name: validName })]);
});

test("물건 CSV의 오류와 중복을 미리 보고, 같은 이름의 새 파일을 선택하면 다시 확인한다", async ({ page }) => {
  const oldName = "미리보기 검증 도서 가";
  const newName = "미리보기 검증 도서 나";
  const csv = [
    "category,name,condition,identifier",
    `book,${oldName},good,0-306-40615-2`,
    `BOOK,${oldName},FAIR,9780306406157`,
    "BOOK,미리보기 오류 도서,GOOD,9780306406150",
  ].join("\n");
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  const inspect = page.getByRole("button", { name: "미리보기", exact: true });
  const confirm = page.getByRole("button", { name: "확인 후 가져오기" });
  await page.goto("/items/import");
  await selectCsv(page, csv);
  await inspect.click();
  await expect(preview).toContainText("가져올 행 1개 · 건너뛸 행 2개");
  const rows = preview.getByRole("listitem");
  await expect(rows).toHaveText([new RegExp(`^2행.*${oldName}.*9780306406157`, "s"), /^3행.*같은 물건/s, /^4행.*체크섬/s]);
  await expect(page.getByRole("button", { name: "가져오기", exact: true })).not.toBeVisible();
  expect(await readExport(page, "/api/export/items")).not.toContainEqual(expect.objectContaining({ name: oldName }));

  await selectCsv(page, csv.replaceAll(oldName, newName));
  await expect(preview).not.toBeVisible();
  await expect(confirm).not.toBeVisible();
  await inspect.click();
  await expect(preview).toContainText(newName);
  await expect(preview).not.toContainText(oldName);
  expect(await readExport(page, "/api/export/items")).not.toContainEqual(expect.objectContaining({ name: newName }));
  await confirm.click();
  await expect(page.getByText("물건 1개를 등록했고, 2행은 건너뛰었습니다.")).toBeVisible();
  const books = (await readExport(page, "/api/export/items"))
    .filter(row => row.name === oldName || row.name === newName || row.name === "미리보기 오류 도서");
  expect(books).toEqual([expect.objectContaining({ name: newName, identifier: "9780306406157", category: "BOOK", condition: "GOOD" })]);

  await selectCsv(page, csv.replaceAll(oldName, newName));
  await inspect.click();
  await expect(preview).toContainText("가져올 행 0개 · 건너뛸 행 3개");
  await expect(confirm).not.toBeVisible();
});

test("다른 탭에서 같은 물건을 등록하면 새 미리보기를 확인하기 전까지 나머지 행도 등록하지 않는다", async ({ page, context }) => {
  const first = "동시 미리보기 게임기 가";
  const second = "동시 미리보기 게임기 나";
  const sampleNames = async () => (await readExport(page, "/api/export/items"))
    .map(row => row.name).filter(name => name === first || name === second).sort();
  await page.goto("/items/import");
  await selectCsv(page, ["category,name,condition", `CONSOLE,${first},GOOD`, `CONSOLE,${second},GOOD`].join("\n"));
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  await expect(preview).toContainText("가져올 행 2개 · 건너뛸 행 0개");
  expect(await sampleNames()).toEqual([]);

  const secondTab = await context.newPage();
  await registerConsole(secondTab, second);
  expect(await sampleNames()).toEqual([second]);
  const confirm = page.getByRole("button", { name: "확인 후 가져오기" });
  await confirm.click();
  await expect(page.getByText(/새로 검사한 내용을 확인해 주세요/)).toBeVisible();
  await expect(preview).toContainText("가져올 행 1개 · 건너뛸 행 1개");
  await expect(preview.getByRole("listitem")).toHaveText([new RegExp(`^2행.*${first}`, "s"), /^3행.*같은 물건/s]);
  expect(await sampleNames()).toEqual([second]);

  await confirm.click();
  await expect(page.getByText("물건 1개를 등록했고, 1행은 건너뛰었습니다.")).toBeVisible();
  expect(await sampleNames()).toEqual([first, second]);
});

test("가격 CSV의 출처·금액과 건너뛸 이유를 미리 보고, 확인한 물건에만 견적을 저장한다", async ({ page }) => {
  const name = "가격 미리보기 게임기";
  await registerConsole(page, name);
  const itemId = new URL(page.url()).pathname.split("/").at(-1)!;
  const exportPath = `/api/export/prices?itemId=${itemId}`;
  await page.getByText("CSV로 한꺼번에 가져오기").click();
  await selectCsv(page, [
    "price_type,amount,source_name,external_id,checked_date,quote_valid_until,memo,is_demo,item_name",
    `buyback_quote,"15,000원", 미리보기 매입점 ,QUOTE-1,2024-01-04,2024-01-31,방문 견적,false,${name}`,
    `BUYBACK_QUOTE,17000,미리보기 매입점,QUOTE-1,2024-01-04,,방문 견적,false,${name}`,
    `ASKING,20000,데모 전용 출처,D-1,2024-01-04,,,true,${name}`,
    "ASKING,30000,다른 물건 출처,T-1,2024-01-04,,,false,다른 게임기",
  ].join("\n"));
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  await expect(preview).toContainText("가져올 행 1개 · 건너뛸 행 3개");
  await expect(preview.getByRole("listitem")).toHaveText([
    /^2행.*미리보기 매입점.*매입 견적.*15,000원/s,
    /^3행.*중복/s,
    /^4행.*데모 자료/s,
    /^5행.*다른 게임기/s,
  ]);
  expect(await readExport(page, exportPath)).toEqual([]);

  await page.getByRole("button", { name: "확인 후 가져오기" }).click();
  await expect(page.getByText("1건을 가져왔고, 3건은 오류로 건너뛰었습니다.")).toBeVisible();
  await expect(page.getByTestId("group-BUYBACK_QUOTE")).toContainText("견적 유효기간 만료");
  expect(await readExport(page, exportPath)).toEqual([expect.objectContaining({
    item_id: itemId, item_name: name, source_name: "미리보기 매입점", amount: "15000",
    price_type: "BUYBACK_QUOTE", input_route: "CSV", quote_valid_until: "2024-01-31", is_demo: "false",
  })]);
});
