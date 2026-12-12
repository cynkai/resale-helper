import { expect, test } from "@playwright/test";
import { parseCsv } from "../../src/lib/domain/csv";

test("한글 조합 방식이 바뀐 물건 CSV는 중복을 미리 알리고 서로 다른 모델만 등록한다", async ({ page }, testInfo) => {
  // Given: 분해형 한글 이름과 모델명으로 이미 가져온 물건.
  const name = "조합 방식 CSV 게임기";
  const header = "category,name,identifier,condition";
  const original = `CONSOLE,${name},한정판-1,GOOD`.normalize("NFD");
  await page.goto("/items/import");
  const file = page.getByLabel("CSV 파일");
  await file.setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(`${header}\n${original}`) });
  await page.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("물건 1개를 등록했습니다.")).toBeVisible();

  // When: 조합형의 같은 물건과 다른 모델을 미리 보고 가져온다.
  await file.setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from([
    header, original.normalize("NFC"), `CONSOLE,${name},한정판-2,GOOD`,
  ].join("\n")) });
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "CSV 미리보기" });
  await expect(preview).toContainText("가져올 행 1개 · 건너뛸 행 1개");
  await expect(preview.getByRole("listitem").first()).toContainText("2행");
  await preview.screenshot({ path: testInfo.outputPath("unicode-dedup-preview.png") });
  await page.getByRole("button", { name: "확인 후 가져오기" }).click();

  // Then: 목록에 두 모델만 남고 원래 저장한 분해형 텍스트는 유지된다.
  await expect(page.getByText("물건 1개를 등록했고, 1행은 건너뛰었습니다.")).toBeVisible();
  const response = await page.request.get("/api/export/items");
  expect(response.ok()).toBe(true);
  const csv = await response.text();
  await testInfo.attach("unicode-inventory.csv", { body: csv, contentType: "text/csv" });
  const [headers = [], ...rows] = parseCsv(csv);
  const names = headers.indexOf("name");
  const identifiers = headers.indexOf("identifier");
  expect(rows.filter(row => row[names]?.normalize("NFC") === name).map(row => [row[names], row[identifiers]])).toEqual([
    [name.normalize("NFD"), "한정판-1".normalize("NFD")],
    [name, "한정판-2"],
  ]);
});
