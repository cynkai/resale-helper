import { expect, test } from "@playwright/test";

test("다른 탭에서 저장한 비용 계산을 덮어쓰지 않고 기존 입력으로 최신 계산과 비교한다", async ({ page, context }) => {
  await page.goto("/items/new");
  await page.locator("#name").fill("비용 계산 동시 수정 검증");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const url = page.url();
  await page.goto(`${url}?list=sort%3Dupdated#net`);
  const form = page.getByTestId("scenario-DIRECT").locator("form").first();
  const save = form.getByRole("button", { name: "금액·비용 저장" });
  await form.locator("[name=saleAmount]").fill("20000");
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) {
    await form.locator(`[name=${field}]`).fill("0");
  }
  await save.click();
  await expect(page.getByTestId("net-DIRECT")).toHaveText("20,000원");
  await form.locator("[name=memo]").fill("포장비 확인 중");

  const other = await context.newPage();
  await other.goto(url);
  const newer = other.getByTestId("scenario-DIRECT").locator("form").first();
  await newer.locator("[name=shipping]").fill("3500");
  await newer.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(other.getByTestId("net-DIRECT")).toHaveText("16,500원");

  await save.click();
  await expect(form.getByRole("alert")).toContainText("다른 화면에서 계산이 바뀌었습니다");
  await expect(form.locator("[name=memo]")).toHaveValue("포장비 확인 중");
  await expect(save).toBeDisabled();
  const [latest] = await Promise.all([
    context.waitForEvent("page"),
    form.getByRole("link", { name: "최신 내용을 새 탭에서 보기" }).click(),
  ]);
  await expect(latest).toHaveURL(`${url}?list=sort%3Dupdated#net`);
  await expect(latest.locator("#direct-shipping")).toHaveValue("3500");
  await expect(latest.locator("#direct-memo")).toHaveValue("");

  page.once("dialog", dialog => dialog.accept());
  await form.getByRole("button", { name: "이 화면에 최신 내용 불러오기" }).click();
  await expect(form.locator("[name=shipping]")).toHaveValue("3500");
  await form.locator("[name=memo]").fill("포장비 확인 완료");
  await save.click();
  await expect(form.getByRole("status")).toHaveText("저장했습니다.");
  await other.reload();
  await expect(newer.locator("[name=shipping]")).toHaveValue("3500");
  await expect(newer.locator("[name=memo]")).toHaveValue("포장비 확인 완료");
});
