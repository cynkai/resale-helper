import { expect, test, type Page } from "@playwright/test";
import type { buildFullExport } from "../../src/lib/domain/full-export";

async function createItem(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  return Number(new URL(page.url()).pathname.split("/").pop());
}

async function exportedItem(page: Page, id: number) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const data: ReturnType<typeof buildFullExport> = await response.json();
  const item = data.items.find((row) => row.id === id);
  if (!item) throw new Error(`내보내기에 물건 ${id}가 없습니다.`);
  return item;
}

test("물건을 다른 탭에서 먼저 고치면 초안을 유지하고 최신 편집창에서 수정할 수 있다", async ({ page, context }) => {
  const original = "두 탭 물건 편집 게임기";
  const updated = "정확한 모델 이름";
  const draft = "두 번째 탭에서 쓴 메모";
  const id = await createItem(page, original);
  await page.getByRole("link", { name: "물건 수정" }).click();
  await expect(page).toHaveURL(/\/items\/\d+\/edit$/);
  const stale = await context.newPage();
  await stale.goto(page.url());
  await stale.locator("#memo").fill(draft);
  await page.locator("#name").fill(updated);
  await page.locator("#status").selectOption("LISTED");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(updated);

  const save = stale.getByRole("button", { name: "저장", exact: true });
  await save.click();
  const warning = stale.getByTestId("edit-conflict");
  await expect(warning).toBeVisible();
  await expect(stale.locator("#memo")).toHaveValue(draft);
  await expect(stale.locator("#name")).toHaveValue(original);
  await expect(save).toBeDisabled();
  expect(await exportedItem(page, id)).toMatchObject({ name: updated, status: "LISTED", memo: null });

  const [latest] = await Promise.all([
    context.waitForEvent("page"),
    warning.getByRole("link", { name: "최신 내용을 새 탭에서 보기" }).click(),
  ]);
  await expect(latest.locator("#name")).toHaveValue(updated);
  await expect(latest.locator("#status")).toHaveValue("LISTED");
  await latest.locator("#memo").fill(await stale.locator("#memo").inputValue());
  await latest.getByRole("button", { name: "저장", exact: true }).click();
  await expect(latest.getByRole("heading", { level: 1 })).toHaveText(updated);
  expect(await exportedItem(latest, id)).toMatchObject({ name: updated, status: "LISTED", memo: draft });
});

test("가격 수정 충돌은 새 금액과 이력을 보존하고 확인 후 메모만 다시 저장할 수 있다", async ({ page, context }) => {
  const name = "두 탭 가격 편집 게임기";
  const id = await createItem(page, name);
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#priceType").selectOption("ASKING");
  await page.locator("#amount").fill("12000");
  await page.locator("#sourceName").fill("가격 편집 장터");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  const filters = new URLSearchParams({ q: "두 탭 가격 편집", category: "CONSOLE", sort: "name" }).toString();
  const detail = `/items/${id}?${new URLSearchParams({ list: filters, days: "all", sort: "checked_desc", hide: "excluded" })}#prices`;
  await page.goto(detail);
  const edit = page.getByRole("row", { name: /가격 편집 장터/ }).getByRole("link", { name: "수정" });
  await edit.click();
  await expect(page).toHaveURL(url => /\/prices\/\d+\/edit$/.test(url.pathname) && url.searchParams.get("list") === filters);
  await expect(page.getByRole("link", { name: `← ${name}` })).toHaveAttribute("href", detail);
  await page.getByRole("link", { name: "취소", exact: true }).click();
  await expect(page).toHaveURL(detail);
  await edit.click();
  await expect(page).toHaveURL(url => /\/prices\/\d+\/edit$/.test(url.pathname) && url.searchParams.get("list") === filters);
  const stale = await context.newPage();
  await stale.goto(page.url());
  const draft = "배송비 포함 여부 다시 확인";
  await stale.locator("#memo").fill(draft);
  await page.locator("#amount").fill("15000");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  await expect(page.getByRole("row", { name: /가격 편집 장터/ })).toContainText("15,000원");

  const save = stale.getByRole("button", { name: "가격 자료 저장" });
  await stale.locator("#amount").fill("-1");
  await save.click();
  await expect(stale.locator("#amount-error")).toBeVisible();
  await expect(stale.locator("#memo")).toHaveValue(draft);
  // 검증 오류를 고쳐도 이 탭에서 처음 열었던 자료를 기준으로 충돌을 확인해야 한다.
  await stale.locator("#amount").fill("12000");
  await save.click();
  const warning = stale.getByTestId("edit-conflict");
  await expect(warning).toBeVisible();
  const staleUrl = new URL(stale.url());
  await expect(warning.getByRole("link", { name: "최신 내용을 새 탭에서 보기" })).toHaveAttribute("href", staleUrl.pathname + staleUrl.search);
  await expect(save).toBeDisabled();
  await expect(stale.locator("#amount")).toHaveValue("12000");
  await expect(stale.locator("#memo")).toHaveValue(draft);
  const [beforeRetry] = (await exportedItem(page, id)).prices;
  expect(beforeRetry).toMatchObject({ amount: 15000, memo: null, previousValues: [{ amount: 12000 }] });

  stale.once("dialog", (dialog) => dialog.dismiss());
  const reset = warning.getByRole("button", { name: "이 화면에 최신 내용 불러오기" });
  await reset.click();
  await expect(stale.locator("#memo")).toHaveValue(draft);
  stale.once("dialog", (dialog) => dialog.accept());
  await reset.click();
  await expect(stale.locator("#amount")).toHaveValue("15000");
  await expect(stale.locator("#memo")).toHaveValue("");
  await stale.locator("#memo").fill(draft);
  await save.click();
  await expect(stale).toHaveURL(detail);
  expect((await exportedItem(stale, id)).prices).toEqual([{ ...beforeRetry, memo: draft }]);
  await stale.getByRole("link", { name: "← 보던 목록" }).click();
  await expect(stale).toHaveURL(`/?${filters}`);
  await expect(stale.getByRole("link", { name: new RegExp(name) })).toBeVisible();
});

test("거래 취소 전에 열었던 물건 편집창에서 판매 완료로 되돌릴 수 없다", async ({ page, context }) => {
  const id = await createItem(page, "거래 취소 전 편집 게임기");
  const itemUrl = page.url();
  await page.locator("#result-channel").fill("직거래");
  await page.locator("#result-amount").fill("13000");
  await page.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("13,000원");
  const stale = await context.newPage();
  await stale.goto(`${itemUrl}/edit`);
  await expect(stale.locator("#status")).toHaveValue("SOLD");
  await stale.locator("#memo").fill("취소 전에 적은 메모");
  await page.getByLabel("삭제 후 물건 상태").selectOption("LISTED");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "결과 기록 삭제" }).click();
  await expect(page.getByTestId("result-summary")).toHaveCount(0);
  await stale.getByRole("button", { name: "저장", exact: true }).click();
  await expect(stale.getByTestId("edit-conflict")).toBeVisible();
  await expect(stale.locator("#memo")).toHaveValue("취소 전에 적은 메모");
  expect(await exportedItem(page, id)).toMatchObject({ status: "LISTED", saleResult: null, memo: null });
});
