import { expect, test, type Locator, type Page } from "@playwright/test";
import type { FullExport } from "../../src/lib/domain/full-export";

const repeated = 'ASKING,12100,응답 테스트,2024-01-01,"매장\n직접 확인"';
const csv = [
  "price_type,amount,source_name,checked_date,memo",
  repeated,
  repeated,
  "ASKING,18200,검증,2024-01-02,택배비 포함",
].join("\n");

const preview = (page: Page) => page.getByRole("region", { name: "CSV 미리보기" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const line = (page: Page, n: number) => preview(page).getByRole("checkbox", { name: `${n}행 가져오기`, exact: true });

function selectFile(page: Page, text = csv, name = "가격.csv") {
  return page.getByLabel("CSV 파일").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
}

async function openImport(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await button(page, "저장").click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const id = Number(new URL(page.url()).pathname.split("/").pop());
  await page.getByText("CSV로 한꺼번에 가져오기").click();
  return async () => {
    const response = await page.request.get("/api/export/all");
    expect(response.ok()).toBe(true);
    const data: FullExport = await response.json();
    const item = data.items.find(row => row.id === id);
    if (!item) throw new Error(`내보내기에 물건 ${id}가 없습니다.`);
    return item.prices.map(price => price.amount).sort((a, b) => a - b);
  };
}

async function loseResponse(page: Page, submit: Locator) {
  // 저장 요청은 서버까지 보내고 브라우저로 돌아오는 응답만 끊는다.
  let status: number | undefined;
  await page.route(page.url(), async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    status = response.status();
    await route.abort();
  }, { times: 1 });
  await submit.click();
  await expect(page.getByText(/가져오기 결과를 확인할 수 없습니다/)).toBeVisible();
  expect(status).toBe(200);
}

test("1MB가 넘는 원본에서 선택한 파일만 보내고 응답이 끊겨도 같은 가격을 중복 저장하지 않는다", async ({ page }) => {
  const amounts = await openImport(page, "분할 후 가격 가져오기 응답 유실");
  const rows = Array.from({ length: 400 }, (_, i) => `ASKING,${5000 + i},분할 확인,2024-01-04,${"한".repeat(900)}\n`);
  await selectFile(page, "price_type,amount,source_name,checked_date,memo\n" + rows.join(""));
  await button(page, "CSV 나누기").click();
  const parts = page.getByRole("region", { name: "나눈 CSV" });
  await parts.getByRole("button", { name: "2번 파일 미리보기" }).click();
  await expect(preview(page)).toContainText("5,399원");
  await expect(preview(page)).not.toContainText("5,000원");
  await preview(page).getByRole("button", { name: "전체 해제" }).click();
  await preview(page).getByText(/나머지 \d+개 행 보기/).click();
  await preview(page).locator('input[name="selectedLine"]').last().check();
  const confirm = button(page, "확인 후 가져오기");
  await loseResponse(page, confirm);
  await expect(parts.getByRole("listitem").last()).toContainText("결과 확인 필요");
  expect(await amounts()).toEqual([5399]);
  await confirm.click();
  await expect(preview(page)).toContainText("이미 가져온 행");
  await expect(confirm).toBeDisabled();
  await button(page, "미리보기 닫기").click();
  await parts.getByRole("button", { name: "1번 파일 미리보기" }).click();
  await expect(preview(page)).toContainText("5,000원");
  await preview(page).getByRole("button", { name: "전체 해제" }).click();
  await line(page, 2).check();
  await confirm.click();
  await expect(parts.getByRole("listitem").first()).toContainText("최근 저장 1행");
  expect(await amounts()).toEqual([5000, 5399]);
});

test("바로 가져온 뒤 응답이 끊기면 재시도에서 저장을 보류하고, 직접 다시 체크한 행만 추가한다", async ({ page }) => {
  const amounts = await openImport(page, "가격 바로 가져오기 응답 유실");
  await selectFile(page);
  const direct = button(page, "가져오기");
  await loseResponse(page, direct);
  expect(await amounts()).toEqual([12100, 12100, 18200]);

  await direct.click();
  await expect(preview(page).getByRole("listitem").filter({ hasText: "이미 가져온 행" })).toHaveCount(3);
  await expect(preview(page).getByRole("checkbox", { checked: true })).toHaveCount(0);
  const confirm = button(page, "확인 후 가져오기");
  await expect(confirm).toBeDisabled();
  expect(await amounts()).toEqual([12100, 12100, 18200]);
  await line(page, 6).check();
  await confirm.click();
  await expect(page.getByText(/1건을 가져왔습니다/)).toBeVisible();
  expect(await amounts()).toEqual([12100, 12100, 18200, 18200]);
});

test("선택 저장의 응답이 끊겨도 같은 값의 다른 줄은 구분하고, 파일 이름만 바꿔도 등록한 줄을 기억한다", async ({ page }) => {
  const amounts = await openImport(page, "가격 선택 저장 응답 유실");
  await selectFile(page);
  await button(page, "미리보기").click();
  await line(page, 4).uncheck();
  await line(page, 6).uncheck();
  const confirm = button(page, "확인 후 가져오기");
  await loseResponse(page, confirm);
  expect(await amounts()).toEqual([12100]);

  await confirm.click();
  await expect(preview(page).getByRole("listitem").first()).toContainText("이미 가져온 행");
  await expect(confirm).toBeDisabled();
  expect(await amounts()).toEqual([12100]);
  await selectFile(page, csv, "이름만 바꾼 가격.csv");
  await button(page, "미리보기").click();
  await expect(line(page, 2)).not.toBeChecked();
  await expect(line(page, 4)).toBeChecked();
  await expect(line(page, 6)).toBeChecked();
  await line(page, 2).check();
  await expect(preview(page)).toContainText("선택한 행 3개 · 이 중 재등록 1개");
  await button(page, "새 행만 선택").click();
  await expect(line(page, 2)).not.toBeChecked();
  await expect(preview(page)).toContainText("선택한 행 2개 · 이 중 재등록 0개");
  await confirm.click();
  await expect(page.getByText(/2건을 가져왔습니다/)).toBeVisible();
  expect(await amounts()).toEqual([12100, 12100, 18200]);
});

test("파일 이름이 같아도 내용이 바뀌면 새 파일로 검사하고 기존 매물 번호와 원문 주소의 중복은 막는다", async ({ page }) => {
  const amounts = await openImport(page, "가격 파일 교체");
  const mixed = [
    "price_type,amount,source_name,checked_date,external_id,source_url",
    "ASKING,11000,장터,2024-01-01,,",
    "ASKING,12000,장터,2024-01-01,ID-1,",
    "ASKING,13000,장터,2024-01-01,,https://example.com/item/3",
  ].join("\n");
  await selectFile(page, mixed);
  await button(page, "가져오기").click();
  await expect(page.getByText("3건을 가져왔습니다.")).toBeVisible();
  await selectFile(page, mixed.replace("11000", "14500"));
  await button(page, "미리보기").click();
  await expect(preview(page)).not.toContainText("이미 가져온 행");
  await expect(line(page, 2)).toBeChecked();
  await expect(preview(page).getByRole("checkbox")).toHaveCount(1);
  await expect(preview(page).getByRole("listitem").filter({ hasText: "중복" })).toHaveCount(2);
  await button(page, "확인 후 가져오기").click();
  await expect(page.getByText(/1건을 가져왔고, 2건은 오류로 건너뛰었습니다/)).toBeVisible();
  expect(await amounts()).toEqual([11000, 12000, 13000, 14500]);
});

test("다른 탭이 한 행을 먼저 저장하면 브라우저 기본 폼도 나머지 행까지 새로 확인한 뒤 저장한다", async ({ page, browser }) => {
  const amounts = await openImport(page, "가격 두 탭 동시 저장");
  const other = await browser.newPage({ javaScriptEnabled: false });
  try {
    await other.goto(page.url());
    await other.getByText("CSV로 한꺼번에 가져오기").click();
    await selectFile(other);
    await button(other, "미리보기").click();
    await expect(preview(other).getByRole("checkbox", { checked: true })).toHaveCount(3);
    await selectFile(page);
    await button(page, "미리보기").click();
    await line(page, 4).uncheck();
    await line(page, 6).uncheck();
    await button(page, "확인 후 가져오기").click();
    await expect(page.getByText(/1건을 가져왔습니다/)).toBeVisible();

    const confirm = button(other, "확인 후 가져오기");
    await selectFile(other);
    await confirm.click();
    await expect(preview(other)).toContainText("이미 가져온 행");
    await expect(line(other, 2)).not.toBeChecked();
    await expect(line(other, 4)).toBeChecked();
    await expect(line(other, 6)).toBeChecked();
    expect(await amounts()).toEqual([12100]);
    await selectFile(other);
    await confirm.click();
    await expect(other.getByText(/2건을 가져왔습니다/)).toBeVisible();
    expect(await amounts()).toEqual([12100, 12100, 18200]);
  } finally {
    await other.close();
  }
});
