import { expect, test } from "@playwright/test";

test("가격 자료 없이 계산을 저장해도 목록에서 방법 선택·판매글·판매 결과로 이어진다", async ({ page }, testInfo) => {
  const name = "수동 계산 다음 할 일 검증 기기";
  let itemPath: string | undefined;
  let itemId: string | undefined;
  try {
    await page.goto("/items/new");
    await page.locator("#category").selectOption("CONSOLE");
    await page.locator("#name").fill(name);
    await page.locator("#condition").selectOption("GOOD");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page).toHaveURL(/\/items\/\d+$/);
    itemPath = new URL(page.url()).pathname;
    itemId = itemPath.split("/").pop()!;
    const direct = page.getByTestId("scenario-DIRECT");
    await direct.locator("#direct-saleAmount").fill("24000");
    await direct.locator("#direct-shipping").fill("3000");
    for (const field of ["feeAmount", "packing", "transport"]) await direct.locator(`#direct-${field}`).fill("0");
    await direct.getByRole("button", { name: "금액·비용 저장" }).click();
    await expect(page.getByTestId("net-DIRECT")).toHaveText("21,000원");

    const query = new URLSearchParams({ q: name, step: "CHOOSE_METHOD" });
    await page.goto(`/?${query}`);
    const next = page.getByTestId(`next-step-${itemId}`);
    await expect(next).toContainText("판매 방법 정하기");
    await expect(page.getByTestId("step-filter")).toContainText("판매 방법 정하기 1");
    const download = await page.getByRole("link", { name: "현재 목록 CSV 받기" }).getAttribute("href");
    const csv = await page.request.get(download!);
    expect(csv.ok()).toBe(true);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toContain(name);
    await next.click();
    await expect(page).toHaveURL(url => url.pathname === itemPath && url.hash === "#choose" && url.searchParams.get("list") === query.toString());
    await page.getByRole("button", { name: "개인에게 직접 판매로 정하기" }).click();
    await expect(page.getByTestId("chosen")).toContainText("예상 실수령액 21,000원");

    await page.goto(`/?${new URLSearchParams({ q: name })}`);
    await expect(next).toContainText("판매글 복사해 올리기");
    await next.click();
    await expect(page).toHaveURL(url => url.pathname === itemPath && url.hash === "#listing");
    await page.getByTestId("set-status-LISTED").click();
    await expect(page.getByTestId("set-status-OWNED")).toBeVisible();
    await page.goto(`/?${new URLSearchParams({ q: name, step: "RECORD_RESULT" })}`);
    await expect(next).toContainText("팔리면 판매 결과 기록하기");
    await page.screenshot({ path: testInfo.outputPath("manual-scenario-next-step.png") });
    await next.click();
    await expect(page).toHaveURL(url => url.pathname === itemPath && url.hash === "#result");
    const exported = await (await page.request.get("/api/export/all")).json();
    expect(exported.items.find((item: { id: number }) => String(item.id) === itemId).prices).toEqual([]);
  } finally {
    if (itemPath && itemId) {
      await page.goto(itemPath);
      page.once("dialog", dialog => void dialog.accept());
      await page.getByRole("button", { name: "물건 삭제" }).click();
      await expect(page.getByTestId("trashed-notice")).toBeVisible();
      await page.goto("/trash");
      const fixture = page.getByTestId(`trashed-${itemId}`);
      page.once("dialog", dialog => void dialog.accept());
      await fixture.getByRole("button", { name: "완전히 지우기" }).click();
      await expect(fixture).toHaveCount(0);
    }
  }
});
