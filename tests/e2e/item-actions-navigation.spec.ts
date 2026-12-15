import { expect, test } from "@playwright/test";

test("목록에서 물건을 수정·복제·삭제하거나 요약을 봐도 검색 조건과 순서를 유지한다", async ({ page, context }) => {
  const run = Date.now();
  const original = `목록 도구 원본 ${run}`;
  const neighbor = `목록 도구 이웃 ${run}`;
  const query = `도구 & + ${run}`;
  const list = new URLSearchParams({ q: query, category: "CONSOLE", status: "OWNED", sort: "name" }).toString();
  await page.goto("/items/import");
  await page.getByLabel("CSV 파일").setInputFiles({
    name: "item-actions.csv", mimeType: "text/csv",
    buffer: Buffer.from(`category,name,condition,status,memo\nCONSOLE,${original},GOOD,OWNED,${query}\nCONSOLE,${neighbor},GOOD,OWNED,${query}`),
  });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 2개를 등록했습니다.")).toBeVisible();
  await page.goto(`/?${list}`);
  await page.getByRole("link", { name: new RegExp(original) }).click();
  await expect(page).toHaveURL(url => /^\/items\/\d+$/.test(url.pathname) && url.searchParams.get("list") === list);
  const detail = new URL(page.url());
  const edit = page.getByRole("link", { name: "물건 수정", exact: true });
  const editUrl = new URL(detail.href);
  editUrl.pathname += "/edit";
  await expect(edit).toHaveAttribute("href", editUrl.pathname + editUrl.search);

  await page.getByRole("link", { name: "한 장 요약" }).click();
  await page.getByRole("link", { name: `← ${original}` }).click();
  await expect(page).toHaveURL(detail.href);
  await edit.click();
  const cancel = page.getByRole("link", { name: "취소", exact: true });
  await cancel.click();
  await expect(page).toHaveURL(detail.href);

  await edit.click();
  const stale = await context.newPage();
  await stale.goto(editUrl.href);
  await page.locator("#name").fill("");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.locator("#name")).toHaveAttribute("aria-invalid", "true");
  await page.locator("#name").fill("목록 도구 수정");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(detail.href);
  await stale.locator("#name").fill("이전 초안");
  await stale.getByRole("button", { name: "저장", exact: true }).click();
  await expect(stale.getByTestId("edit-conflict").getByRole("link")).toHaveAttribute("href", editUrl.pathname + editUrl.search);
  await stale.close();

  await page.getByRole("button", { name: "같은 물건 하나 더 등록" }).click();
  await expect(page.getByTestId("copied-notice")).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get("list") === list && url.searchParams.get("copied") === "1");
  await page.locator("#name").fill("목록 도구 사본");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("목록 도구 사본");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "물건 삭제" }).click();
  await expect(page.getByTestId("trashed-notice")).toBeVisible();
  const back = new URL(page.url());
  expect(back.searchParams.get("trashed")).toBe("1");
  back.searchParams.delete("trashed");
  expect(back.searchParams.toString()).toBe(list);
  await expect(page.getByRole("link", { name: /목록 도구 사본/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /목록 도구 수정/ })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(neighbor) })).toBeVisible();
});
