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

async function exportedItems(page: Page) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const data: ReturnType<typeof buildFullExport> = await response.json();
  return data.items;
}

for (const entry of [
  { prefix: "offer", dateField: "receivedDate", submit: "제안 기록", collection: "offers" },
  { prefix: "posted", dateField: "postedDate", submit: "올린 가격 기록", collection: "postedPrices" },
] as const) {
  for (const removed of ["trash", "purge"] as const) {
    test(`${entry.submit}: 다른 탭에서 ${removed === "trash" ? "휴지통에 옮긴" : "완전히 삭제한"} 물건의 입력값을 보존한다`, async ({ page, context }) => {
      const id = await createItem(page, `${entry.submit} 복구 ${removed}`);
      const stale = await context.newPage();
      await stale.goto(page.url());
      const draft = { date: "2020-03-04", amount: "12345", channel: "복구 장터", memo: "복구 후에도 남길 조건" };
      await stale.locator(`#${entry.prefix}-${entry.dateField}`).fill(draft.date);
      await stale.locator(`#${entry.prefix}-amount`).fill(draft.amount);
      await stale.locator(`#${entry.prefix}-channel`).fill(draft.channel);
      await stale.locator(`#${entry.prefix}-memo`).fill(draft.memo);
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "물건 삭제", exact: true }).click();
      await expect(page).toHaveURL(/\?trashed=1$/);
      await page.goto("/trash");
      const trashed = page.getByTestId(`trashed-${id}`);
      await expect(trashed).toBeVisible();
      if (removed === "purge") {
        page.once("dialog", (dialog) => dialog.accept());
        await trashed.getByRole("button", { name: "완전히 지우기", exact: true }).click();
        await expect(trashed).toHaveCount(0);
      }

      const save = stale.getByRole("button", { name: entry.submit, exact: true });
      await save.click();

      const form = stale.locator("form").filter({ has: save });
      await expect(form.getByRole("status")).toContainText("되살린 뒤 다시 저장");
      await expect(form.getByRole("status")).toContainText("입력 내용을 복사");
      await expect(stale.locator(`#${entry.prefix}-${entry.dateField}`)).toHaveValue(draft.date);
      await expect(stale.locator(`#${entry.prefix}-amount`)).toHaveValue(draft.amount);
      await expect(stale.locator(`#${entry.prefix}-channel`)).toHaveValue(draft.channel);
      await expect(stale.locator(`#${entry.prefix}-memo`)).toHaveValue(draft.memo);
      await expect(save).toBeEnabled();
      if (removed === "trash") {
        await trashed.getByRole("button", { name: "되살리기", exact: true }).click();
        await expect(trashed).toHaveCount(0);
        const restored = (await exportedItems(page)).find((item) => item.id === id);
        expect(restored?.[entry.collection]).toEqual([]);
        await save.click();
        await expect(form.getByRole("status")).toContainText("기록했습니다");
        await expect(stale.locator(`#${entry.prefix}-amount`)).toHaveValue("");
        const saved = (await exportedItems(page)).find((item) => item.id === id);
        expect(saved?.[entry.collection]).toEqual([
          expect.objectContaining({ [entry.dateField]: draft.date, amount: 12345, channel: draft.channel, memo: draft.memo }),
        ]);
      } else {
        expect((await exportedItems(page)).find((item) => item.id === id)).toBeUndefined();
      }
    });
  }
}
