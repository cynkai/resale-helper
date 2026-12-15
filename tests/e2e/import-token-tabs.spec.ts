import { expect, test } from "@playwright/test";

// 토큰이 보이는 화면과 발급 응답을 테스트 추적 파일에 저장하지 않는다.
test.use({ trace: "off" });

test("다른 탭에서 재발급·폐기하면 이전 토큰의 원문과 복사 버튼을 숨긴다", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "토큰 만들기" }).click();
  await expect(page.getByRole("button", { name: "토큰 복사" })).toBeVisible();
  const draft = "저장하지 않은 확장 ID";
  await page.locator("#extensionId").fill(draft);

  const other = await page.context().newPage();
  await other.goto("/settings");
  other.once("dialog", dialog => dialog.accept());
  await other.getByRole("button", { name: "토큰 재발급" }).click();
  await expect(other.getByRole("button", { name: "토큰 복사" })).toBeVisible();
  const notice = "다른 탭에서 토큰 설정이 바뀌어 이전 토큰을 숨겼습니다.";
  await expect(page.getByText(notice)).toBeVisible();
  await expect(page.getByTestId("token-value")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "토큰 복사" })).toHaveCount(0);
  await expect(page.locator("#extensionId")).toHaveValue(draft);
  await expect(page.getByTestId("token-status")).toHaveText("다른 탭에서 토큰 설정을 변경했습니다.");
  await expect(page.getByText("가져오기 API 상태 확인 필요")).toBeVisible();

  // 기존 탭에서 현재 토큰을 확인하고 폐기하면 재발급한 탭의 원문도 숨겨진다.
  await page.getByRole("button", { name: "현재 상태 확인" }).click();
  await expect(page.getByTestId("token-status")).toContainText("토큰 있음");
  await expect(page.getByText("가져오기 API 켜짐")).toBeVisible();
  await expect(page.locator("#extensionId")).toHaveValue(draft);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "토큰 폐기" }).click();
  await expect(page.getByTestId("token-status")).toHaveText("토큰 없음");
  await expect(other.getByText(notice)).toBeVisible();
  await expect(other.getByTestId("token-value")).toHaveCount(0);
  await expect(other.getByRole("button", { name: "토큰 복사" })).toHaveCount(0);
  await expect(other.getByTestId("token-status")).toHaveText("다른 탭에서 토큰 설정을 변경했습니다.");
  await expect(other.getByText("가져오기 API 상태 확인 필요")).toBeVisible();
  await other.getByRole("button", { name: "현재 상태 확인" }).click();
  await expect(other.getByTestId("token-status")).toHaveText("토큰 없음");
  await expect(other.getByText("가져오기 API 꺼짐")).toBeVisible();
  await expect(other.getByRole("button", { name: "토큰 만들기" })).toBeVisible();
  await other.close();
});

test.describe("기본 폼의 여러 확인 버튼", () => {
  test.use({ javaScriptEnabled: false });

  test("토큰 재발급과 폐기를 모두 펼쳐도 확인한 동작 하나만 제출한다", async ({ page }) => {
    await page.goto("/settings");
    const token = page.locator("#import-token");
    await token.getByRole("button", { name: "토큰 만들기" }).click();
    await expect(page.getByTestId("token-status")).toContainText("토큰 있음");
    const generation = token.locator('input[name="tokenGeneration"]');
    const before = await generation.inputValue();
    await token.locator("summary").filter({ hasText: "토큰 폐기" }).click();
    await token.locator("summary").filter({ hasText: "토큰 재발급" }).click();
    await expect(generation).toHaveValue(before);
    await token.getByRole("button", { name: "확인 후 토큰 재발급" }).click();
    await expect(generation).toHaveValue(String(Number(before) + 1));
    await expect(page.getByTestId("token-status")).toContainText("토큰 있음");
    await token.locator("summary").filter({ hasText: "토큰 폐기" }).click();
    await token.getByRole("button", { name: "확인 후 토큰 폐기" }).click();
    await expect(page.getByTestId("token-status")).toHaveText("토큰 없음");
  });
});
