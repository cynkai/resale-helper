import { expect, test } from "@playwright/test";

test("기록 비우기는 설정 화면을 연 뒤 추가되거나 횟수가 늘어난 사용 기록을 보존한다", async ({ page, request }) => {
  const clear = async () => {
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "기록 비우기" }).click();
  };
  const section = page.locator("#import-log");
  const rows = page.getByTestId("import-log").locator("tbody tr");

  // 다른 로컬 도구의 요청을 설정 탭과 독립적으로 보낸다.
  await request.post("/api/import/prices", { data: {} });
  await request.get("/api/import/items");
  await page.goto("/settings");
  await expect(rows.first()).toContainText("물건 목록 읽기");
  await request.get("/api/import/items");
  await clear();
  await expect(section.getByRole("status")).toContainText("사용 기록이 바뀌어 비우지 않았습니다");
  await expect(rows.first()).toContainText("× 2회");

  await request.post("/api/import/prices", { data: {} });
  await clear();
  await expect(rows.first()).toContainText("가격 자료 넣기");
  await expect(rows.nth(1)).toContainText("× 2회");
  await clear();
  await expect(page.getByTestId("import-log-empty")).toBeVisible();
  await expect(section.getByRole("status")).toHaveText("사용 기록을 비웠습니다.");
});
