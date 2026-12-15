import { expect, test, type Page } from "@playwright/test";

async function createTemplate(page: Page, name: string, body: string) {
  await page.locator("#tpl-new-name").fill(name);
  await page.locator("#tpl-new-body").fill(body);
  await page.getByRole("button", { name: "템플릿 만들기" }).click();
  const template = page.getByTestId(/^template-\d+$/).filter({ has: page.locator(`input[name="name"][value="${name}"]`) });
  return template.locator('input[name="templateId"]').first().inputValue();
}

async function createPriceBackedItem(page: Page, itemName: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(itemName);
  await page.locator("#condition").selectOption("GOOD");
  await page.locator("#purchaseAmount").fill("76543");
  await page.locator("#memo").fill("내부 보관 메모");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#priceType").selectOption("ASKING");
  await page.locator("#sourceName").fill("판매글 비교 장터");
  await page.locator("#amount").fill("12000");
  await page.locator("#memo").fill("판매자가 제시한 가격");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  const direct = page.getByTestId("scenario-DIRECT");
  await direct.locator("#direct-basis").selectOption({ index: 1 });
  for (const field of ["feeAmount", "shipping", "packing", "transport"]) await direct.locator(`#direct-${field}`).fill("0");
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await page.getByRole("button", { name: "개인에게 직접 판매로 정하기" }).click();
  await expect(page.getByTestId("chosen")).toContainText("12,000원");
  await expect(page.getByTestId("draft-body")).toContainText("희망 가격: 12,000원");
  return itemPath;
}

async function changeSourceAmount(page: Page) {
  await page.getByRole("row", { name: /판매글 비교 장터/ }).getByRole("link", { name: "수정" }).click();
  await page.locator("#amount").fill("18000");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  await expect(page.getByTestId("listing-price-warning")).toContainText("금액이 저장 후 바뀌었습니다");
}

async function addSecondScenario(page: Page) {
  const add = page.getByTestId("add-scenario-DIRECT");
  await add.locator("summary").click();
  await add.locator("#direct-new-channel").fill("직거래 장터");
  await add.locator("#direct-new-saleAmount").fill("24000");
  await add.getByRole("button", { name: "새 계산 저장" }).click();
  await expect(page.getByTestId(/^scenario-DIRECT-\d+$/)).toHaveCount(2);
}

async function deleteScenario(page: Page, channelLabel: string) {
  const scenario = page.getByTestId(/^scenario-DIRECT-\d+$/).filter({ has: page.getByText(channelLabel, { exact: true }) });
  await scenario.getByText("이 계산 고치기·지우기", { exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await scenario.getByRole("button", { name: "이 계산 지우기" }).click();
}

test("두 탭에서 모든 계산을 지워도 선택 당시 금액을 확인하고 선택을 취소할 수 있다", async ({ page, context }) => {
  const itemPath = await createPriceBackedItem(page, "빈 계산 목록 확인 게임기");
  await addSecondScenario(page);
  const second = await context.newPage();
  await second.goto(itemPath);
  await expect(second.getByTestId(/^scenario-DIRECT-\d+$/)).toHaveCount(2);
  await deleteScenario(page, "직거래 장터");
  await expect(page.getByTestId(/^scenario-DIRECT-\d+$/)).toHaveCount(0);
  await deleteScenario(second, "이름 없는 계산");
  const choose = second.locator("#choose");
  await expect(choose).toContainText("위 2단계에서 금액과 비용을 저장");
  await expect(choose.getByTestId("chosen")).toContainText("선택 당시 금액 12,000원");
  await expect(choose.getByTestId("choice-outdated")).toBeVisible();
  await choose.getByRole("button", { name: "선택 취소" }).click();
  await expect(choose.getByTestId("chosen")).toHaveCount(0);
  await expect(choose.getByRole("button", { name: "선택 취소" })).toHaveCount(0);
  await second.reload();
  await expect(choose).toContainText("위 2단계에서 금액과 비용을 저장");
  await expect(choose.getByTestId("chosen")).toHaveCount(0);
  await expect(second.getByTestId("listing-price-warning")).toHaveCount(0);
});

test("선택한 계산을 지우면 새 판매처를 선택하기까지 판매글과 템플릿에서 가격을 뺀다", async ({ page }) => {
  await page.goto("/templates");
  const templateId = await createTemplate(page, "삭제된 계산 가격", "{이름}\n판매가 {가격}");
  const itemPath = await createPriceBackedItem(page, "선택 삭제 확인 게임기");
  await addSecondScenario(page);
  await deleteScenario(page, "이름 없는 계산");
  await expect(page.getByTestId("choice-outdated")).toBeVisible();
  await expect(page.getByTestId("draft-body")).not.toContainText("희망 가격");
  const template = page.getByTestId(`rendered-template-${templateId}`);
  await expect(template.locator("pre")).toHaveText("선택 삭제 확인 게임기");
  await template.getByRole("button").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("선택 삭제 확인 게임기");
  await page.goto(`/templates?preview=${itemPath.split("/").pop()}`);
  await expect(page.getByTestId(`template-${templateId}`).locator("pre")).toHaveText("선택 삭제 확인 게임기");
  await page.getByTestId("listing-price-warning").getByRole("link", { name: "판매 방법 선택" }).click();
  await expect(page).toHaveURL(new RegExp(`${itemPath}#choose$`));
  await page.getByRole("button", { name: "개인에게 직접 판매 · 직거래 장터로 정하기" }).click();
  await expect(page.getByTestId("draft-body")).toContainText("희망 가격: 24,000원");
  await expect(template.locator("pre")).toContainText("판매가 24,000원");
});

test("이름 없는 계산을 지우고 다시 만들어도 선택 전에는 판매글과 복사 문구에 새 가격을 넣지 않는다", async ({ page }) => {
  await page.goto("/templates");
  const templateId = await createTemplate(page, "동명 계산 확인", "{이름}\n판매가 {가격}");
  const itemName = "동명 계산 검증 게임기";
  const itemPath = await createPriceBackedItem(page, itemName);
  const direct = page.getByTestId("scenario-DIRECT");
  const remove = direct.getByRole("button", { name: "이 계산 지우기" });
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await expect(remove).toHaveCount(0);
  await direct.locator("#direct-saleAmount").fill("24000");
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(remove).toBeVisible();
  await page.reload();

  await expect(page.getByTestId("chosen")).toContainText("선택 당시 금액 12,000원");
  await expect(page.getByTestId("choice-outdated")).toBeVisible();
  await expect(page.getByTestId("listing-price-warning")).toBeVisible();
  await expect(page.getByTestId("draft-body")).not.toContainText("희망 가격");
  await page.locator("#listing").getByRole("button", { name: "제목+본문 복사" }).click();
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(clipboard).toContain(itemName);
  expect(await clipboard()).not.toMatch(/희망 가격|12,000|24,000/);
  await page.goto(`/templates?preview=${itemPath.split("/").pop()}`);
  await expect(page.getByTestId(`template-preview-${templateId}`).locator("pre")).toHaveText(itemName);
  await page.goto(itemPath);
  await page.getByRole("button", { name: "개인에게 직접 판매로 정하기" }).click();
  await expect(page.getByTestId("draft-body")).toContainText("희망 가격: 24,000원");
  await expect(page.getByTestId(`rendered-template-${templateId}`).locator("pre")).toContainText("판매가 24,000원");
});

test("가격 자료가 바뀌면 공개용 복사와 템플릿 미리보기에서 금액을 빼고, 직접 확인한 뒤 다시 반영한다", async ({ page }) => {
  const itemName = "판매글 금액 확인용 게임기";
  const templateName = "금액 확인 판매글";
  await page.goto("/templates");
  const mixedId = await createTemplate(page, templateName, "{이름} 팝니다.\n희망 가격 {가격}");
  const onlyId = await createTemplate(page, "금액만 확인", "{가격}");
  const itemPath = await createPriceBackedItem(page, itemName);
  const previewPath = `/templates?preview=${itemPath.split("/").pop()}`;
  const only = page.getByTestId(`rendered-template-${onlyId}`);
  await expect(only.locator("pre")).toHaveText("12,000원");

  await changeSourceAmount(page);
  const warning = page.getByTestId("listing-price-warning");
  const listing = page.locator("#listing");
  await expect(page.getByTestId("draft-compact")).not.toContainText("희망 가격");
  await expect(only).toContainText("채울 수 있는 내용이 없습니다.");
  await expect(only.getByRole("button")).toHaveCount(0);
  await listing.getByRole("button", { name: "제목+본문 복사" }).click();
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(clipboard).toContain(itemName);
  expect(await clipboard()).not.toMatch(/희망 가격|12,000|18,000|내부 보관 메모|76,543/);
  await page.getByTestId(`rendered-template-${mixedId}`).getByRole("button", { name: `‘${templateName}’ 복사` }).click();
  await expect.poll(clipboard).toBe(`${itemName} 팝니다.`);

  await page.goto(previewPath);
  const preview = page.getByTestId(`template-preview-${mixedId}`);
  await expect(preview.locator("pre")).toHaveText(await clipboard());
  await expect(page.getByTestId(`template-preview-${onlyId}`)).toContainText("채울 수 있는 내용이 없습니다.");
  await warning.getByRole("link", { name: "실수령액 계산 확인" }).click();
  await expect(page).toHaveURL(new RegExp(`${itemPath}#net$`));
  const direct = page.getByTestId("scenario-DIRECT");
  await direct.getByRole("button", { name: "최신 기준 금액 적용" }).click();
  await direct.getByRole("button", { name: "금액·비용 저장" }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByTestId("chosen")).toContainText("12,000원");
  await expect(page.getByTestId("listing-price-updated")).toBeVisible();
  await expect(page.getByTestId("draft-body")).toContainText("희망 가격: 18,000원");
  await only.getByRole("button").click();
  await expect.poll(clipboard).toBe("18,000원");
  await page.goto(previewPath);
  await expect(warning).toHaveCount(0);
  await expect(page.getByTestId("listing-price-updated")).toBeVisible();
  await expect(preview.locator("pre")).toHaveText(`${itemName} 팝니다.\n희망 가격 18,000원`);
});

test("다른 탭에서 바뀐 가격은 기본·사용자 판매글 복사 직전에 확인하고 클립보드의 이전 내용을 보존한다", async ({ page, context }) => {
  const name = "두 탭 복사용 게임기";
  const templateName = "두 탭 복사용 글";
  await page.goto("/templates");
  const templateId = await createTemplate(page, templateName, "{이름}\n희망액 {가격}");
  const itemPath = await createPriceBackedItem(page, name);
  const defaultTab = await context.newPage();
  const templateTab = await context.newPage();
  await defaultTab.goto(itemPath);
  await templateTab.goto(itemPath);
  const template = templateTab.getByTestId(`rendered-template-${templateId}`);
  await expect(template.locator("pre")).toContainText("12,000원");
  await changeSourceAmount(page);
  await expect(defaultTab.getByTestId("draft-body")).toContainText("12,000원");
  await expect(template.locator("pre")).toContainText("12,000원");

  const sentinel = "클립보드에 있던 문장";
  for (const [tab, label] of [[defaultTab, "제목+본문 복사"], [templateTab, `‘${templateName}’ 복사`]] as const) {
    await tab.bringToFront();
    await tab.evaluate((text) => navigator.clipboard.writeText(text), sentinel);
    const button = tab.getByRole("button", { name: label, exact: true });
    await button.click();
    await expect(tab.getByTestId("listing-copy-feedback")).toContainText("판매글 내용이 바뀌었습니다");
    await expect(tab.getByTestId("listing-price-warning")).toBeVisible();
    expect(await tab.evaluate(() => navigator.clipboard.readText())).toBe(sentinel);
    const reviewed = tab === defaultTab
      ? `${await tab.getByTestId("draft-title").innerText()}\n\n${await tab.getByTestId("draft-body").innerText()}`
      : await template.locator("pre").innerText();
    expect(reviewed).toContain(name);
    expect(reviewed).not.toMatch(/희망|12,000|18,000/);
    await button.click();
    await expect.poll(() => tab.evaluate(() => navigator.clipboard.readText())).toBe(reviewed);
  }

  await page.getByRole("button", { name: /데모 보기/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "데모 모드" })).toBeVisible();
  await defaultTab.bringToFront();
  await defaultTab.evaluate((text) => navigator.clipboard.writeText(text), sentinel);
  await defaultTab.getByRole("button", { name: "제목 복사", exact: true }).click();
  await expect(defaultTab.getByText("찾을 수 없는 화면입니다.")).toBeVisible();
  expect(await defaultTab.evaluate(() => navigator.clipboard.readText())).toBe(sentinel);
});

test("여러 줄 하자와 구성품을 한 줄 본문으로 복사하고 항목별 본문은 보존한다", async ({ page }) => {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill("여러 줄 설명 게임기");
  await page.locator("#condition").selectOption("GOOD");
  const defects = "상판 모서리 마모\n\n스틱 쏠림";
  const components = "본체\n충전기\n보관 상자";
  await page.locator("#defects").fill(defects);
  await page.locator("#components").fill(components);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);

  const body = (await page.getByTestId("draft-body").textContent())?.replace(/\r\n?/g, "\n");
  expect(body).toContain(defects);
  expect(body).toContain(components);
  const compact = await page.getByTestId("draft-compact").textContent();
  expect(compact).not.toMatch(/[\r\n\u2028\u2029]/u);
  expect(compact).toContain("하자: 상판 모서리 마모 / 스틱 쏠림");
  expect(compact).toContain("구성품: 본체 / 충전기 / 보관 상자");
  await page.getByRole("button", { name: "한 줄 본문 복사", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(compact);
  await page.getByRole("button", { name: "제목+본문 복사", exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n?/g, "\n"))
    .toBe(`여러 줄 설명 게임기\n\n${body}`);
});
