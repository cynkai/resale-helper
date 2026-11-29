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
