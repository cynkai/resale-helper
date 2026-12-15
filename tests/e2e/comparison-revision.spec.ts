import { expect, test as base, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { openDb } from "../../src/lib/db/client";
import { items, priceRecords } from "../../src/lib/db/schema";
import type { buildFullExport } from "../../src/lib/domain/full-export";

const sources = ["비교 장터 A", "비교 장터 B"];
const test = base.extend<{ itemPath: string }>({
  itemPath: async ({}, runTest) => {
    const { db, close } = openDb("data/e2e.db");
    try {
      const { id } = db.insert(items).values({ category: "CONSOLE", name: "비교 원본 확인 기기", condition: "GOOD" })
        .returning({ id: items.id }).get();
      try {
        const price = { itemId: id, priceType: "ASKING", amountMinor: 12000, checkedDate: "2026-11-01", inputRoute: "MANUAL" } as const;
        db.insert(priceRecords).values(sources.map(sourceName => ({ ...price, sourceName }))).run();
        await runTest(`/items/${id}`);
      } finally {
        db.delete(items).where(eq(items.id, id)).run();
      }
    } finally {
      close();
    }
  },
});

async function visitPrices(page: Page, path: string, included: boolean) {
  await page.goto(path);
  if (!included) {
    for (const source of sources) {
      const row = page.getByRole("row").filter({ hasText: source });
      await row.getByRole("button", { name: /비교에서 빼기/ }).click();
      await expect(row).toContainText("직접 제외함");
    }
  }
}

async function exportedPrices(page: Page, path: string) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const data: ReturnType<typeof buildFullExport> = await response.json();
  const item = data.items.find((row) => row.id === Number(path.split("/").pop()));
  if (!item) throw new Error("Missing exported item");
  return item.prices;
}

for (const included of [false, true]) {
  for (const bulk of [false, true]) {
    test(`stale ${bulk ? "bulk" : "single"} ${included ? "inclusion" : "exclusion"} preserves all evidence and allows reviewed retry`, async ({ page, context, itemPath: path }) => {
      await visitPrices(page, path, !included);
      const list = await context.newPage();
      const params = new URLSearchParams({ days: "all", sort: "amount_desc", list: "q=비교&category=CONSOLE" });
      await list.goto(`${path}?${params}#prices`);
      const originalUrl = list.url();
      const a = list.getByRole("row").filter({ hasText: "비교 장터 A" });
      const b = list.getByRole("row").filter({ hasText: "비교 장터 B" });
      const edited = page.getByRole("row").filter({ hasText: "비교 장터 B" });
      await edited.getByRole("link", { name: "수정", exact: true }).click();
      await page.locator("#amount").fill("18000");
      await page.getByRole("button", { name: "가격 자료 저장" }).click();
      await expect(edited).toContainText("18,000원");
      const before = await exportedPrices(page, path);
      const submit = async () => {
        if (bulk) {
          await a.getByRole("checkbox").check();
          await b.getByRole("checkbox").check();
          await list.getByTestId("bulk-prices").getByRole("button", { name: included ? "다시 포함" : "비교에서 빼기", exact: true }).click();
        } else {
          await b.getByRole("button", { name: included ? /다시 포함/ : /비교에서 빼기/ }).click();
        }
      };
      await submit();
      await expect(list.locator("#prices").getByRole("alert")).toContainText(bulk ? "한 건도 비교 포함 여부를 바꾸지 않았습니다" : "비교 포함 여부를 바꾸지 않았습니다");
      await expect(list).toHaveURL(originalUrl);
      await expect(b).toContainText("18,000원");
      expect(await exportedPrices(list, path)).toEqual(before);
      await test.info().attach("rejected-comparison-records", { body: JSON.stringify(before, null, 2), contentType: "application/json" });
      await list.locator("#prices").screenshot({ path: test.info().outputPath("stale-comparison.png") });
      await submit();
      await expect(list.locator("#prices").getByRole("status")).toContainText(bulk ? "2건의 비교 포함 여부를 바꿨습니다" : included ? "비교에 다시 포함했습니다" : "비교에서 뺐습니다");
      await expect(list).toHaveURL(originalUrl);
      const after = await exportedPrices(list, path);
      expect(after).toEqual(before.map((price) => ({ ...price, includedInComparison: bulk || price.sourceName === "비교 장터 B" ? included : price.includedInComparison })));
      await test.info().attach("reviewed-comparison-records", { body: JSON.stringify(after, null, 2), contentType: "application/json" });
    });
  }

  test(`bulk ${included ? "inclusion" : "exclusion"} rejects a deleted selection member without partial changes`, async ({ page, context, itemPath: path }) => {
    await visitPrices(page, path, !included);
    const list = await context.newPage();
    await list.goto(`${path}?days=all#prices`);
    const a = list.getByRole("row").filter({ hasText: "비교 장터 A" });
    const b = list.getByRole("row").filter({ hasText: "비교 장터 B" });
    await a.getByRole("checkbox").check();
    await b.getByRole("checkbox").check();
    page.on("dialog", (dialog) => dialog.accept());
    const deleted = page.getByRole("row").filter({ hasText: "비교 장터 B" });
    await deleted.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(deleted).toHaveCount(0);
    const before = await exportedPrices(page, path);
    await list.getByTestId("bulk-prices").getByRole("button", { name: included ? "다시 포함" : "비교에서 빼기", exact: true }).click();
    await expect(list.locator("#prices").getByRole("alert")).toContainText("한 건도 비교 포함 여부를 바꾸지 않았습니다");
    await expect(b).toHaveCount(0);
    expect(await exportedPrices(list, path)).toEqual(before);
    await test.info().attach("deleted-selection-records", { body: JSON.stringify(before, null, 2), contentType: "application/json" });
    await list.locator("#prices").screenshot({ path: test.info().outputPath("deleted-selection.png") });
    await a.getByRole("checkbox").check();
    await list.getByTestId("bulk-prices").getByRole("button", { name: included ? "다시 포함" : "비교에서 빼기", exact: true }).click();
    await expect(list.locator("#prices").getByRole("status")).toContainText("1건의 비교 포함 여부를 바꿨습니다");
    expect(await exportedPrices(list, path)).toEqual(before.map((price) => ({ ...price, includedInComparison: included })));
  });
}
