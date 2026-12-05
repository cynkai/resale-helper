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

test("iPad·Apple Watch·AirPods 모델 번호로 연결 방식과 케이스 크기까지 확인한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("ELECTRONICS");
  const identifier = page.locator("#identifier");
  const name = page.locator("#name");
  const apply = page.getByRole("button", { name: "모델 정보 적용" });
  await expect(page.locator("#identifier-hint")).toContainText("iPhone·iPad·Apple Watch·AirPods");

  await identifier.fill("a-2757");
  await expect(page.getByText("iPad(10세대) Wi-Fi + Cellular · A2757")).toBeVisible();
  await identifier.fill("A2985");
  await expect(page.getByText("Apple Watch Series 9 (GPS + Cellular) 45mm · A2985")).toBeVisible();
  await identifier.fill("a 2968");
  await expect(page.getByText("AirPods Pro 2용 MagSafe 충전 케이스(USB-C) · A2968")).toBeVisible();

  await identifier.fill("a2757");
  await apply.click();
  await expect(identifier).toHaveValue("A2757");
  await expect(name).toHaveValue("iPad(10세대) Wi-Fi + Cellular");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("iPad(10세대) Wi-Fi + Cellular");
  await expect(page.locator("#info")).toContainText("A2757");

  await page.goto(`${page.url()}/edit`);
  await page.locator("#category").selectOption("CONSOLE");
  await expect(page.locator("#identifier-hint")).toContainText("Nintendo Switch");
});

test("PlayStation 모델 번호로 디스크 드라이브 여부와 슬림·Pro 모델을 확인한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  const identifier = page.locator("#identifier");
  const name = page.locator("#name");
  const apply = page.getByRole("button", { name: "모델 정보 적용" });
  await expect(page.locator("#identifier-hint")).toContainText("PlayStation");

  await identifier.fill("cfi-1218b");
  await expect(page.getByText("PlayStation 5 디지털 에디션 · CFI-1218B")).toBeVisible();
  // 끝 글자가 없으면 디스크 드라이브 여부를 알 수 없어 안내하지 않는다
  await identifier.fill("CFI-1218");
  await expect(page.getByText(/· CFI-1218/)).toHaveCount(0);
  await expect(apply).toHaveCount(0);
  await identifier.fill("CUH-2218A");
  await expect(page.getByText("PlayStation 4 (슬림 모델) · CUH-2218A")).toBeVisible();

  await identifier.fill("cfi 7022");
  await apply.click();
  await expect(identifier).toHaveValue("CFI-7022");
  await expect(name).toHaveValue("PlayStation 5 Pro");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PlayStation 5 Pro");
  await expect(page.locator("#info")).toContainText("CFI-7022");
});

test("예전 Nintendo 본체는 설명서에 적힌 지역 표시까지 남긴다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  const identifier = page.locator("#identifier");
  const name = page.locator("#name");
  const apply = page.getByRole("button", { name: "모델 정보 적용" });
  await expect(page.locator("#identifier-hint")).toContainText("3DS·DS·Wii");

  await identifier.fill("rvl-101");
  await expect(page.getByText("Wii (게임큐브 미지원 모델) · RVL-101")).toBeVisible();
  // New 3DS 계열은 지역 없이 적으므로 지역을 붙이면 추측하지 않는다
  await identifier.fill("RED-001(KOR)");
  await expect(page.getByText(/· RED-001/)).toHaveCount(0);
  await expect(apply).toHaveCount(0);

  await identifier.fill("spr 001 (kor)");
  await expect(page.getByText("Nintendo 3DS XL · SPR-001(KOR)")).toBeVisible();
  await apply.click();
  await expect(identifier).toHaveValue("SPR-001(KOR)");
  await expect(name).toHaveValue("Nintendo 3DS XL");
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nintendo 3DS XL");
  await expect(page.locator("#info")).toContainText("SPR-001(KOR)");
});
