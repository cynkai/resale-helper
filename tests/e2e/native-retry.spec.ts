import { expect, test, type Browser, type Page } from "@playwright/test";
import type { FullExport } from "../../src/lib/domain/full-export";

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
  const data: FullExport = await response.json();
  const item = data.items.find(row => row.id === id);
  if (!item) throw new Error(`내보내기에 물건 ${id}가 없습니다.`);
  return item;
}

async function withNativeForm(browser: Browser, url: string, check: (form: Page) => Promise<void>) {
  const form = await browser.newPage({ javaScriptEnabled: false });
  try {
    await form.goto(url);
    await check(form);
  } finally {
    await form.close();
  }
}

for (const changed of [true, false]) {
  const outcome = changed ? "다른 탭의 변경을 보호한다" : "고친 값을 저장한다";

  test(`기본 폼에서 산 가격 오류를 고치면 ${outcome}`, async ({ page, browser }) => {
    const id = await createItem(page, `산 가격 재시도 ${outcome}`);
    await page.getByRole("link", { name: "물건 수정" }).click();
    await expect(page).toHaveURL(/\/edit$/);
    await withNativeForm(browser, page.url(), async form => {
      const save = form.getByRole("button", { name: "저장", exact: true });
      await form.locator("#purchaseAmount").fill("-1");
      await form.locator("#memo").fill("산 가격 초안");
      if (changed) {
        await page.locator("#identifier").fill("NEW-7");
        await page.getByRole("button", { name: "저장", exact: true }).click();
        await expect(page).toHaveURL(`/items/${id}`);
      }
      await save.click();
      await expect(form.locator("#purchaseAmount-error")).toBeVisible();
      await expect(form.locator("#memo")).toHaveValue("산 가격 초안");
      await form.locator("#purchaseAmount").fill("43000");
      await save.click();
      if (changed) {
        await expect(form.getByTestId("edit-conflict")).toContainText("물건 정보가 바뀌었습니다");
        await expect(save).toBeDisabled();
        await expect(form.locator("#purchaseAmount")).toHaveValue("43000");
        expect(await exportedItem(page, id)).toMatchObject({ identifier: "NEW-7", memo: null, purchase: { amount: null } });
      } else {
        await expect(form).toHaveURL(`/items/${id}`);
        expect(await exportedItem(page, id)).toMatchObject({ memo: "산 가격 초안", purchase: { amount: 43000 } });
      }
    });
  });

  test(`기본 폼에서 게시 가격 오류를 고치면 ${outcome}`, async ({ page, browser }) => {
    const id = await createItem(page, `게시 가격 재시도 ${outcome}`);
    await page.locator("#posted-amount").fill("12000");
    await page.getByRole("button", { name: "올린 가격 기록" }).click();
    await page.getByTestId("posted-prices").getByRole("link", { name: "수정" }).click();
    await expect(page).toHaveURL(/\/posted\/\d+\/edit$/);
    await withNativeForm(browser, page.url(), async form => {
      const save = form.getByRole("button", { name: "수정 저장" });
      await form.locator("#posted-amount").fill("-1");
      await form.locator("#posted-memo").fill("게시 가격 초안");
      if (changed) {
        await page.locator("#posted-amount").fill("21000");
        await page.getByRole("button", { name: "수정 저장" }).click();
        await expect(page).toHaveURL(/#posted-\d+$/);
      }
      await save.click();
      await expect(form.locator("#posted-amount-error")).toBeVisible();
      await expect(form.locator("#posted-memo")).toHaveValue("게시 가격 초안");
      await form.locator("#posted-amount").fill("13800");
      await save.click();
      if (changed) {
        await expect(form.getByTestId("edit-conflict")).toContainText("게시 가격 기록을 수정했습니다");
        await expect(save).toBeDisabled();
        await expect(form.locator("#posted-amount")).toHaveValue("13800");
        expect((await exportedItem(page, id)).postedPrices).toMatchObject([{ amount: 21000, memo: null }]);
      } else {
        await expect(form).toHaveURL(/#posted-\d+$/);
        expect((await exportedItem(page, id)).postedPrices).toMatchObject([{ amount: 13800, memo: "게시 가격 초안" }]);
      }
    });
  });

  test(`기본 폼에서 판매 결과 입력 오류가 나면 초안을 남기고 ${outcome}`, async ({ page, browser }) => {
    const id = await createItem(page, `판매 결과 재시도 ${outcome}`);
    await withNativeForm(browser, page.url(), async form => {
      const save = form.getByRole("button", { name: "판매 결과 저장" });
      const draft = { channel: "거래 초안", amount: "39000", costTotal: "3500", soldDate: "2026-01-01", minutesSpent: "-1", memo: "결과 메모" };
      for (const [key, value] of Object.entries(draft)) await form.locator(`#result-${key}`).fill(value);
      if (changed) {
        await page.locator("#result-channel").fill("다른 거래");
        await page.locator("#result-amount").fill("44000");
        await page.getByRole("button", { name: "판매 결과 저장" }).click();
        await expect(page.getByTestId("result-summary")).toContainText("44,000원");
      }
      await save.click();
      await expect(form.locator("#result-minutesSpent-error")).toBeVisible();
      for (const [key, value] of Object.entries(draft)) await expect(form.locator(`#result-${key}`)).toHaveValue(value);
      if (changed) {
        await expect(form.getByText(/다른 화면에서 판매 결과가 바뀌었습니다/)).toBeVisible();
        await expect(save).toBeDisabled();
        expect((await exportedItem(page, id)).saleResult).toMatchObject({ channel: "다른 거래", amount: 44000, memo: null });
      } else {
        expect((await exportedItem(page, id)).saleResult).toBeNull();
        await form.locator("#result-minutesSpent").fill("15");
        await save.click();
        await expect(form.getByTestId("result-summary")).toContainText("39,000원");
        expect((await exportedItem(page, id)).saleResult).toMatchObject({ ...draft, amount: 39000, costTotal: 3500, minutesSpent: 15 });
      }
    });
  });
}

test("기본 폼에서 입력 오류 후 제안이 거절되면 직접 쓴 판매처는 남기고 금액을 다시 확인한다", async ({ page, browser }) => {
  const id = await createItem(page, "거절된 제안에서 판매 결과 재시도");
  await page.locator("#offer-channel").fill("제안 장터");
  await page.locator("#offer-amount").fill("25200");
  await page.getByRole("button", { name: "제안 기록", exact: true }).click();
  const offers = page.locator("#offers");
  await offers.getByRole("button", { name: "받기로 함으로 표시" }).click();
  await expect(offers.getByText("받기로 함", { exact: true })).toBeVisible();
  await withNativeForm(browser, page.url(), async form => {
    const save = form.getByRole("button", { name: "판매 결과 저장" });
    await expect(form.locator("#result-amount")).toHaveValue("25200");
    await form.locator("#result-channel").fill("직접 쓴 판매처");
    await form.locator("#result-memo").fill("택배비 포함");
    await form.locator("#result-minutesSpent").fill("-1");
    await save.click();
    await expect(form.locator("#result-minutesSpent-error")).toBeVisible();
    await expect(form.locator("#result-amount")).toHaveValue("25200");
    await offers.getByRole("button", { name: "거절함으로 표시" }).click();
    await expect(offers.getByText("거절함", { exact: true })).toBeVisible();
    await form.locator("#result-minutesSpent").fill("22");
    await save.click();
    await expect(form.getByText(/받기로 한 제안이 바뀌어/)).toBeVisible();
    await expect(form.locator("#result-amount")).toHaveValue("");
    await expect(form.locator("#result-channel")).toHaveValue("직접 쓴 판매처");
    await expect(form.locator("#result-memo")).toHaveValue("택배비 포함");
    expect(await exportedItem(page, id)).toMatchObject({ offers: [{ status: "DECLINED" }], saleResult: null });
    await form.locator("#result-amount").fill("18200");
    await save.click();
    await expect(form.getByTestId("result-summary")).toContainText("18,200원");
    expect((await exportedItem(page, id)).saleResult).toMatchObject({
      channel: "직접 쓴 판매처", amount: 18200, memo: "택배비 포함", minutesSpent: 22,
    });
  });
});
