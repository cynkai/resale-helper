import { expect, test, type Page } from "@playwright/test";
import type { buildFullExport } from "../../src/lib/domain/full-export";

async function createItem(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

type Scenario = { channel: string; fee: { amount: string } | { rate: string }; shipping: string; packing: string; transport: string };

async function saveDirect(page: Page, scenario: Scenario, additional = false) {
  if (additional) await page.getByTestId("add-scenario-DIRECT").locator("summary").click();
  const prefix = additional ? "#direct-new-" : "#direct-";
  const form = page.locator("form").filter({ has: page.locator(prefix + "channel") });
  await form.locator('[name="channel"]').fill(scenario.channel);
  await form.locator('[name="saleAmount"]').fill("12345");
  if ("rate" in scenario.fee) {
    await form.getByRole("radio", { name: "비율(%)" }).check();
    await form.locator('[name="feeRate"]').fill(scenario.fee.rate);
  } else {
    await form.locator('[name="feeAmount"]').fill(scenario.fee.amount);
  }
  for (const cost of ["shipping", "packing", "transport"] as const) await form.locator(`[name="${cost}"]`).fill(scenario[cost]);
  await form.getByRole("button", { name: additional ? "새 계산 저장" : "금액·비용 저장" }).click();
  await expect(page.getByTestId("scenario-DIRECT").locator("p.font-medium").filter({ hasText: scenario.channel })).toBeVisible();
}

async function exportItem(page: Page, name: string) {
  const response = await page.request.get("/api/export/all");
  expect(response.ok()).toBe(true);
  const body: ReturnType<typeof buildFullExport> = await response.json();
  const item = body.items.find((row) => row.name === name);
  expect(item).toBeDefined();
  return item;
}

test("매입 계산 없이 판매처별 정액·비율 수수료로 목표 실수령액에 필요한 최저 판매금액을 계산한다", async ({ page }) => {
  const name = "목표 실수령액 비교용 게임기";
  await createItem(page, name);
  const panel = page.getByTestId("target-net");
  await expect(panel).toHaveCount(0);
  await saveDirect(page, { channel: "택배 거래", fee: { amount: "200" }, shipping: "300", packing: "50", transport: "0" });
  await saveDirect(page, { channel: "비율 장터", fee: { rate: "50" }, shipping: "0", packing: "0", transport: "0" }, true);
  const before = await exportItem(page, name);
  await panel.locator("summary").click();
  const target = panel.getByLabel("목표 실수령액 (원)");
  await target.fill("1,001원");
  const flat = panel.getByRole("listitem").filter({ hasText: "택배 거래" });
  const rate = panel.getByRole("listitem").filter({ hasText: "비율 장터" });
  await expect(flat).toContainText(/최소 판매금액\s*1,551원/);
  await expect(flat).toContainText(/수수료\s*200원/);
  // 2,001원의 50%는 1,001원으로 반올림되어 1,000원만 남는다.
  await expect(rate).toContainText(/최소 판매금액\s*2,002원/);
  await expect(rate).toContainText(/실수령액\s*1,001원/);
  await target.fill("0");
  await expect(flat).toContainText(/최소 판매금액\s*550원/);
  await expect(rate).toContainText(/최소 판매금액\s*0원/);
  await target.fill("-1");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(target).toHaveValue("");
  expect(await exportItem(page, name)).toEqual(before);
});

test("직접 판매 비용이 비었거나 수수료로 목표에 도달할 수 없을 때 이유를 구분한다", async ({ page }) => {
  await createItem(page, "목표 실수령액 예외용 게임기");
  await saveDirect(page, { channel: "비용 미정", fee: { amount: "0" }, shipping: "", packing: "0", transport: "" });
  await saveDirect(page, { channel: "전액 수수료", fee: { rate: "100" }, shipping: "0", packing: "0", transport: "0" }, true);
  const panel = page.getByTestId("target-net");
  await panel.locator("summary").click();
  await panel.getByLabel("목표 실수령액 (원)").fill("1");
  const missing = panel.getByRole("listitem").filter({ hasText: "비용 미정" });
  await expect(missing).toContainText("판매자 부담 배송비");
  await expect(missing).toContainText("교통비");
  await expect(panel.getByRole("listitem").filter({ hasText: "전액 수수료" })).toContainText("목표에 도달할 수 없습니다");
  await expect(panel.getByText(/최소 판매금액.*원/)).toHaveCount(0);
});
