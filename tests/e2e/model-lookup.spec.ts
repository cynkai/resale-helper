import { expect, test } from "@playwright/test";

test("기기의 모델 번호를 확인해 적용하고 수정할 때 직접 지은 이름을 유지한다", async ({ page }) => {
  await page.goto("/items/new");
  const category = page.locator("#category");
  const identifier = page.locator("#identifier");
  const name = page.locator("#name");
  const apply = page.getByRole("button", { name: "모델 정보 적용" });

  await category.selectOption("CONSOLE");
  await identifier.fill("hac001(-01)");
  await expect(page.getByText(/Nintendo Switch.*HAC-001\(-01\)/)).toBeVisible();
  await expect(identifier).toHaveValue("hac001(-01)");
  await expect(name).toHaveValue("");
  await apply.click();
  await expect(identifier).toHaveValue("HAC-001(-01)");
  await expect(name).toHaveValue(/Nintendo Switch/);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  await expect(page.locator("#info")).toContainText("HAC-001(-01)");

  await page.goto(`${page.url()}/edit`);
  await name.fill("내가 지은 물건 이름");
  await identifier.fill("HEG-002");
  await expect(apply).toHaveCount(0);
  await identifier.fill("heg001");
  await apply.click();
  await expect(identifier).toHaveValue("HEG-001");
  await expect(name).toHaveValue("내가 지은 물건 이름");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("내가 지은 물건 이름");
  await expect(page.locator("#info")).toContainText("HEG-001");
});

test("모델 번호를 바로잡으면 이전에 적용한 제품명도 바로잡을 수 있다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("ELECTRONICS");
  const identifier = page.locator("#identifier");
  const name = page.locator("#name");
  const apply = page.getByRole("button", { name: "모델 정보 적용" });

  await identifier.fill("A3102");
  await apply.click();
  await expect(name).toHaveValue("iPhone 15 Pro");
  await identifier.fill("A2848"); // 같은 제품의 다른 지역 모델
  await expect(name).toHaveValue("iPhone 15 Pro");
  await identifier.fill("A3090");
  await expect(name).toHaveValue("");
  await apply.click();
  await expect(name).toHaveValue("iPhone 15");

  await identifier.fill("a-3293");
  await apply.click();
  await expect(identifier).toHaveValue("A3293");
  await expect(name).toHaveValue("iPhone 16 Pro");
  await name.fill("선물 받은 아이폰");
  await identifier.fill("a-3517");
  await apply.click();
  await expect(name).toHaveValue("선물 받은 아이폰");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("선물 받은 아이폰");
  await expect(page.locator("#info")).toContainText("A3517");
});
