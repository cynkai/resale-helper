import { expect, test } from "@playwright/test";

test("ISBN이 바뀌면 조회한 서지정보만 지우고 직접 확인한 값과 같은 ISBN 표기는 유지한다", async ({ page }) => {
  await page.route("**/api/books/lookup?*", async route => {
    const second = new URL(route.request().url()).searchParams.get("isbn") === "9780131103627";
    await route.fulfill({ json: {
      status: "found", isbn13: second ? "9780131103627" : "9780306406157", providerLabel: "테스트 서지정보",
      data: second
        ? { title: "두 번째 책", author: null, publisher: null, edition: null }
        : { title: "첫 번째 책", author: "첫 저자", publisher: "첫 출판사", edition: "첫 판본" },
    } });
  });
  await page.goto("/items/new");
  await page.locator("#identifier").fill("9780306406157");
  await page.getByRole("button", { name: "서지정보 조회" }).click();
  await expect(page.locator("#name")).toHaveValue("첫 번째 책");
  await page.locator("#identifier").fill("0-306-40615-2");
  await expect(page.locator("#name")).toHaveValue("첫 번째 책");
  await page.locator("#edition").fill("직접 확인한 판본");
  await page.locator("#publisher").fill("");
  await page.locator("#identifier").fill("9780131103627");
  for (const field of ["name", "author", "publisher"]) await expect(page.locator(`#${field}`)).toHaveValue("");
  await expect(page.locator("#edition")).toHaveValue("직접 확인한 판본");
  await page.getByRole("button", { name: "서지정보 조회" }).click();
  await expect(page.locator("#name")).toHaveValue("두 번째 책");
  await expect(page.locator("#author")).toHaveValue("");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  const itemId = itemPath.split("/").pop();
  try {
    await page.getByRole("link", { name: "물건 수정", exact: true }).click();
    await expect(page.locator("#identifier")).toHaveValue("9780131103627");
    await expect(page.locator("#name")).toHaveValue("두 번째 책");
    await expect(page.locator("#author")).toHaveValue("");
    await expect(page.locator("#edition")).toHaveValue("직접 확인한 판본");

    // 수정 화면을 다시 열면 저장된 값의 입력 경로는 알 수 없다.
    await page.locator("#identifier").fill("9780306406157");
    await expect(page.locator("#name")).toHaveValue("두 번째 책");
    await page.getByRole("button", { name: "서지정보 조회" }).click();
    await expect(page.locator("#name")).toHaveValue("첫 번째 책");
    await page.locator("#category").selectOption("CONSOLE");
    await expect(page.locator("#name")).toHaveValue("");
    await page.locator("#category").selectOption("BOOK");
    await expect(page.locator("#author")).toHaveValue("");
  } finally {
    await page.goto(itemPath);
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "물건 삭제" }).click();
    await expect(page.getByTestId("trashed-notice")).toBeVisible();
    await page.goto("/trash");
    page.once("dialog", dialog => dialog.accept());
    const trashed = page.getByTestId(`trashed-${itemId}`);
    await trashed.getByRole("button", { name: "완전히 지우기" }).click();
    await expect(trashed).toHaveCount(0);
  }
});

test("조회 결과와 같은 직접 입력은 보존하고 반복 조회한 자동 입력은 ISBN 변경 시 비운다", async ({ page }) => {
  await page.route("**/api/books/lookup?*", route => route.fulfill({ json: {
    status: "found", isbn13: "9780306406157", providerLabel: "테스트 서지정보",
    data: { title: "직접 확인한 제목", author: "조회한 저자", publisher: null, edition: null },
  } }));
  await page.goto("/items/new");
  await page.locator("#identifier").fill("9780306406157");
  await page.locator("#name").fill("직접 확인한 제목");
  await page.getByRole("button", { name: "서지정보 조회" }).click();
  await expect(page.locator("#author")).toHaveValue("조회한 저자");
  await page.getByRole("button", { name: "서지정보 조회" }).click();
  await expect(page.getByRole("button", { name: "서지정보 조회" })).toBeEnabled();
  await page.locator("#identifier").fill("9780131103627");
  await expect(page.locator("#name")).toHaveValue("직접 확인한 제목");
  await expect(page.locator("#author")).toHaveValue("");
});
