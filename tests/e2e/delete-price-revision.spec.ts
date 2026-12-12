import { expect, test, type Page } from "@playwright/test";
import type { buildFullExport } from "../../src/lib/domain/full-export";

async function fixture(page: Page) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("삭제 원본 확인 기기");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const path = new URL(page.url()).pathname;
  for (const source of ["삭제 장터 A", "삭제 장터 B"]) {
    await page.goto(`${path}/prices/new`);
    await page.locator("#sourceName").fill(source);
    await page.locator("#amount").fill("12000");
    await page.locator("#checkedDate").fill("2026-11-01");
    await page.getByRole("button", { name: "가격 자료 저장" }).click();
    await expect(page).toHaveURL(new RegExp(`${path}#prices$`));
  }
  return path;
}

async function exportedPrices(page: Page, path: string) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const data: ReturnType<typeof buildFullExport> = await response.json();
  const item = data.items.find((row) => row.id === Number(path.split("/").pop()));
  if (!item) throw new Error("Missing exported item");
  return item.prices;
}

for (const bulk of [false, true]) {
  for (const change of ["amount", "inclusion"] as const) {
    test(`stale ${bulk ? "bulk" : "single"} deletion after ${change} change preserves every record and allows reviewed retry`, async ({ page, context }) => {
      const path = await fixture(page);
      const edited = page.getByRole("row").filter({ hasText: "삭제 장터 B" });
      if (change === "inclusion") {
        await edited.getByRole("button", { name: /비교에서 빼기/ }).click();
        await expect(edited).toContainText("직접 제외함");
      }
      const list = await context.newPage();
      list.on("dialog", (dialog) => dialog.accept());
      const params = new URLSearchParams({ days: "all", sort: "amount_desc", list: "q=삭제&category=CONSOLE" });
      await list.goto(`${path}?${params}#prices`);
      const originalUrl = list.url();
      const a = list.getByRole("row").filter({ hasText: "삭제 장터 A" });
      const b = list.getByRole("row").filter({ hasText: "삭제 장터 B" });
      if (change === "amount") {
        await edited.getByRole("link", { name: "수정", exact: true }).click();
        await page.locator("#amount").fill("18000");
        await page.getByRole("button", { name: "가격 자료 저장" }).click();
        await expect(edited).toContainText("18,000원");
      } else {
        await expect(b).toContainText("직접 제외함");
        await edited.getByRole("button", { name: /다시 포함/ }).click();
        await expect(edited).not.toContainText("직접 제외함");
      }
      const before = await exportedPrices(page, path);
      expect(before.find((price) => price.sourceName === "삭제 장터 B")).toMatchObject(change === "amount"
        ? { amount: 18000, previousValues: [{ amount: 12000 }] }
        : { amount: 12000, includedInComparison: true, previousValues: [] });
      if (bulk) {
        await a.getByRole("checkbox").check();
        await b.getByRole("checkbox").check();
      }
      await (bulk ? list.getByTestId("bulk-prices") : b).getByRole("button", { name: "삭제", exact: true }).click();

      const feedback = list.locator("#prices").getByRole("alert");
      await expect(feedback).toContainText(bulk ? "한 건도 휴지통으로 옮기지 않았습니다" : "삭제하지 않았습니다");
      await expect(feedback).toContainText("갱신된 금액·출처·확인일·비교 포함 여부를 확인");
      await expect(list).toHaveURL(originalUrl);
      await expect(a).toContainText("12,000원");
      await expect(b).toContainText(change === "amount" ? "18,000원" : "12,000원");
      await expect(b).not.toContainText("직접 제외함");
      expect(await exportedPrices(list, path)).toEqual(before);
      await test.info().attach("stale-delete-records", { body: JSON.stringify(before, null, 2), contentType: "application/json" });
      await list.locator("#prices").screenshot({ path: test.info().outputPath("stale-delete.png") });

      if (bulk) {
        await a.getByRole("checkbox").check();
        await b.getByRole("checkbox").check();
      }
      await (bulk ? list.getByTestId("bulk-prices") : b).getByRole("button", { name: "삭제", exact: true }).click();
      await expect(b).toHaveCount(0);
      await expect(list.locator("#prices").getByRole("status")).toContainText("휴지통으로 옮겼습니다");
      await expect(list).toHaveURL(originalUrl);
      const after = await exportedPrices(list, path);
      expect(after).toEqual(bulk ? [] : before.filter((price) => price.sourceName === "삭제 장터 A"));
      await test.info().attach("fresh-delete-records", { body: JSON.stringify(after, null, 2), contentType: "application/json" });
      await list.locator("#prices").screenshot({ path: test.info().outputPath("fresh-delete.png") });
    });
  }

  test(`${bulk ? "bulk" : "single"} deletion rejects missing deletion revision`, async ({ page }) => {
    const path = await fixture(page);
    page.on("dialog", (dialog) => dialog.accept());
    const a = page.getByRole("row").filter({ hasText: "삭제 장터 A" });
    const b = page.getByRole("row").filter({ hasText: "삭제 장터 B" });
    const before = await exportedPrices(page, path);
    if (bulk) {
      await a.getByRole("checkbox").check();
      await b.getByRole("checkbox").check();
      await b.locator('input[name^="deleteRevision-"]').evaluate((element) => element.remove());
    } else {
      await b.locator("form").filter({ has: page.getByRole("button", { name: "삭제", exact: true }) }).locator('input[name="deleteRevision"]').evaluate((element) => element.remove());
    }
    await (bulk ? page.getByTestId("bulk-prices") : b).getByRole("button", { name: "삭제", exact: true }).click();
    await expect(page.locator("#prices").getByRole("alert")).toContainText("삭제할 자료 정보가 없습니다");
    expect(await exportedPrices(page, path)).toEqual(before);
    await page.locator("#prices").screenshot({ path: test.info().outputPath("missing-delete-revision.png") });
    await page.reload();
    await expect(a).toContainText("12,000원");
    await expect(b).toContainText("12,000원");
  });
}
