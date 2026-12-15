import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { expect, test, type Page } from "@playwright/test";

// 이 테스트는 실제로 휴지통을 비우므로, 다른 E2E가 남긴 휴지통도 건드리지 않게 별도 DB에서 실행한다.
test.use({
  baseURL: async ({}, runTests, testInfo) => {
    const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], {
      env: { ...process.env, DATABASE_PATH: testInfo.outputPath("trash.db"), RESALE_DISABLE_EXTERNAL: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const stopped = once(server, "close");
    const lines = createInterface({ input: server.stdout });
    try {
      for await (const line of lines) {
        const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) {
          await runTests(url);
          return;
        }
      }
      throw new Error("휴지통 테스트 전용 서버가 시작하지 않았습니다.");
    } finally {
      lines.close();
      server.kill();
      await stopped;
    }
  },
});

async function registerItem(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  return new URL(page.url()).pathname;
}

async function trashItem(page: Page, path: string) {
  await page.goto(path);
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: "물건 삭제" }).click();
  await expect(page.getByTestId("trashed-notice")).toBeVisible();
}

async function emptyTrash(page: Page) {
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: /^휴지통 비우기/ }).click();
}

test("상세를 연 뒤 저장한 판매 결과는 최신 금액을 확인한 후에만 물건과 함께 휴지통으로 옮긴다", async ({ page, context }) => {
  const name = "거래를 마친 기기";
  const path = await registerItem(page, name);
  const other = await context.newPage();
  await other.goto(path);
  await other.locator("#result-channel").fill("직거래");
  await other.locator("#result-amount").fill("17000");
  await other.getByRole("button", { name: "판매 결과 저장" }).click();
  await expect(other.getByTestId("result-summary")).toContainText("17,000원");

  const remove = page.getByRole("button", { name: "물건 삭제" });
  page.on("dialog", dialog => void dialog.accept());
  await remove.click();
  const warning = page.getByTestId("edit-conflict");
  await expect(warning.getByRole("alert")).toContainText("휴지통으로 옮기지 않았습니다");
  await expect(remove).toBeDisabled();
  await warning.getByRole("button", { name: "이 화면에 최신 내용 불러오기" }).click();
  await expect(page.getByTestId("result-summary")).toContainText("17,000원");
  await remove.click();
  await expect(page.getByTestId("trashed-notice")).toBeVisible();
  await page.goto("/trash");
  await page.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "되살리기" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await page.goto(path);
  await expect(page.getByTestId("result-summary")).toContainText("17,000원");
});

test("일괄 삭제는 이름을 바꾼 물건을 건너뛰고 검색 조건과 정상 처리 건수를 유지한다", async ({ page, context }) => {
  const q = "일괄 확인";
  const path = await registerItem(page, `${q} 원본`);
  await registerItem(page, `${q} 그대로`);
  await page.goto(`/?${new URLSearchParams({ q, sort: "name" })}`);
  const bulk = page.getByTestId("bulk-items");
  await bulk.getByRole("button", { name: "모두 선택" }).click();
  const other = await context.newPage();
  await other.goto(`${path}/edit`);
  await other.locator("#name").fill(`${q} 수정`);
  await other.getByRole("button", { name: "저장", exact: true }).click();
  await expect(other.getByRole("heading", { name: `${q} 수정` })).toBeVisible();

  page.once("dialog", dialog => void dialog.accept());
  await bulk.getByRole("button", { name: "휴지통으로" }).click();
  const notice = page.getByTestId("bulk-items-notice");
  await expect(notice).toContainText("물건 1개를 휴지통으로 옮겼습니다");
  await expect(notice).toContainText("1개는 건너뛰었습니다");
  await expect(page.getByLabel("검색", { exact: true })).toHaveValue(q);
  await expect(page.locator("#sort")).toHaveValue("name");
  await expect(page.getByRole("checkbox", { name: `${q} 수정 선택` })).not.toBeChecked();
  await expect(page.getByRole("link", { name: /일괄 확인 그대로/ })).toHaveCount(0);
  await notice.getByRole("link", { name: "휴지통에서 되살리기" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: q })).toHaveCount(1);
  await expect(page.getByRole("listitem").filter({ hasText: q })).toContainText("그대로");
});

test("일괄 작업 응답을 기다리는 동안 선택을 잠그고 완료 후 다시 선택할 수 있다", async ({ page }) => {
  await registerItem(page, "대기 중인 기기 가");
  await registerItem(page, "대기 중인 기기 나");
  await page.goto("/?q=대기 중인 기기");
  const toolbar = page.getByTestId("bulk-items");
  const a = page.getByRole("checkbox", { name: "대기 중인 기기 가 선택" });
  const b = page.getByRole("checkbox", { name: "대기 중인 기기 나 선택" });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/*", async route => {
    if (route.request().method() === "POST") {
      started.resolve();
      await release.promise;
    }
    await route.continue();
  });
  try {
    await a.check();
    await toolbar.getByRole("button", { name: "판매 중으로 표시" }).click();
    await started.promise;
    await expect(a).toBeDisabled();
    await expect(b).toBeDisabled();
    for (const button of await toolbar.getByRole("button").all()) await expect(button).toBeDisabled();
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(page.getByTestId("bulk-items-notice")).toContainText("물건 1개를 판매 중으로 표시했습니다");
  await expect(page.getByRole("link", { name: /대기 중인 기기 가/ })).toContainText("판매 중");
  await expect(page.getByRole("link", { name: /대기 중인 기기 나/ })).toContainText("보유 중");
  await expect(a).not.toBeChecked();
  await expect(b).toBeEnabled();
  await b.check();
  await toolbar.getByRole("button", { name: "판매 중으로 표시" }).click();
  await expect(page.getByRole("link", { name: /대기 중인 기기 나/ })).toContainText("판매 중");
});

test("다른 탭에서 되살리고 다시 삭제한 물건은 최신 목록을 확인해야 복구된다", async ({ page, context }) => {
  const original = "처음 확인한 기기";
  const revised = "수정 뒤 다시 삭제한 기기";
  const path = await registerItem(page, original);
  await trashItem(page, path);
  await page.goto("/trash");
  await expect(page.getByText(original, { exact: true })).toBeVisible();

  const other = await context.newPage();
  await other.goto("/trash");
  await other.getByRole("button", { name: "되살리기" }).click();
  await expect(other.getByTestId("trash-empty")).toBeVisible();
  await other.goto(`${path}/edit`);
  await other.locator("#name").fill(revised);
  await other.getByRole("button", { name: "저장", exact: true }).click();
  await expect(other.getByRole("heading", { name: revised, exact: true })).toBeVisible();
  await trashItem(other, path);

  await page.getByRole("button", { name: "되살리기" }).click();
  const warning = page.getByRole("alert").filter({ hasText: "되살리지 않았습니다" });
  await expect(warning).toBeVisible();
  const current = page.getByRole("listitem").filter({ hasText: revised });
  await current.getByRole("button", { name: "되살리기" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await expect(warning).toHaveCount(0);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: revised, exact: true })).toBeVisible();
});

test("개별 영구 삭제를 눌러도 다른 탭에서 물건과 함께 휴지통에 넣은 가격 자료가 보존된다", async ({ page, context }) => {
  const item = "가격 이력을 보존할 기기";
  const path = await registerItem(page, item);
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#amount").fill("13000");
  await page.locator("#sourceName").fill("개별 삭제 장터");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  const price = page.getByRole("row").filter({ hasText: "개별 삭제 장터" });
  page.once("dialog", dialog => void dialog.accept());
  await price.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByTestId("trashed-prices-note")).toContainText("1건");
  await page.goto("/trash");
  const reviewed = page.getByRole("listitem").filter({ hasText: "개별 삭제 장터" });
  await expect(reviewed).toContainText("13,000원");
  await trashItem(await context.newPage(), path);

  page.once("dialog", dialog => void dialog.accept());
  await reviewed.getByRole("button", { name: "완전히 지우기" }).click();
  const parent = page.getByRole("listitem").filter({ hasText: item });
  await expect(parent).toContainText("가격 자료 1건");
  const staleWarning = page.getByRole("alert").filter({ hasText: "완전히 지우지 않았습니다" });
  await expect(staleWarning).toBeVisible();
  await parent.getByRole("button", { name: "되살리기" }).click();
  await expect(reviewed).toContainText("13,000원");

  page.once("dialog", dialog => void dialog.accept());
  await reviewed.getByRole("button", { name: "완전히 지우기" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await expect(staleWarning).toHaveCount(0);
});

test("다른 탭에서 휴지통의 물건 하나를 다른 물건으로 바꾸면 다시 확인하기 전까지 지워지지 않는다", async ({ page, context }) => {
  const original = "처음 본 게임기";
  const replacement = "새로 옮긴 게임기";
  const originalPath = await registerItem(page, original);
  const replacementPath = await registerItem(page, replacement);
  await trashItem(page, originalPath);
  await page.goto("/trash");
  await expect(page.getByRole("button", { name: "휴지통 비우기 (물건 1개)" })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toBeVisible();

  const secondTab = await context.newPage();
  await secondTab.goto("/trash");
  await secondTab.getByRole("listitem").filter({ hasText: original }).getByRole("button", { name: "되살리기" }).click();
  await expect(secondTab.getByTestId("trash-empty")).toBeVisible();
  await trashItem(secondTab, replacementPath);
  await expect(page.getByText(original, { exact: true })).toBeVisible();
  await emptyTrash(page);
  await expect(page.getByTestId("trash-changed")).toHaveRole("alert");
  await expect(page.getByText(replacement, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "휴지통 비우기 (물건 1개)" })).toBeVisible();

  await emptyTrash(page);
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await expect(page.getByTestId("trash-changed")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await page.goto(originalPath);
  await expect(page.getByRole("heading", { name: original })).toBeVisible();
});

test("데모에서 연 휴지통으로 실제 자료를 지우지 않고, 실제 목록을 다시 확인한 후에도 데모 휴지통은 보존한다", async ({ page, context }) => {
  const real = "실제 휴지통 물건";
  const demo = "데모 휴지통 물건";
  const realPath = await registerItem(page, real);
  await trashItem(page, realPath);
  const active = await registerItem(page, "가격 자료만 지운 게임기");
  await page.getByRole("link", { name: "가격 자료 추가" }).click();
  await page.locator("#amount").fill("13000");
  await page.locator("#sourceName").fill("실제 휴지통 장터");
  await page.getByRole("button", { name: "가격 자료 저장" }).click();
  const price = page.getByRole("row").filter({ hasText: "실제 휴지통 장터" });
  page.once("dialog", dialog => void dialog.accept());
  await price.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByTestId("trashed-prices-note")).toContainText("1건");

  await page.getByRole("button", { name: /데모 보기/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "데모 모드" })).toBeVisible();
  const demoPath = await registerItem(page, demo);
  await trashItem(page, demoPath);
  await page.goto("/trash");
  await expect(page.getByText(demo, { exact: true })).toBeVisible();
  const secondTab = await context.newPage();
  await secondTab.goto("/");
  await secondTab.getByRole("button", { name: "실제 사용으로 돌아가기" }).click();
  await expect(secondTab.getByRole("button", { name: /데모 보기/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "휴지통 (데모)" })).toBeVisible();

  await emptyTrash(page);
  await expect(page.getByTestId("trash-changed")).toBeVisible();
  await expect(page.getByRole("heading", { name: "휴지통", exact: true })).toBeVisible();
  await expect(page.getByText(real, { exact: true })).toBeVisible();
  await expect(page.getByText(/실제 휴지통 장터/)).toBeVisible();
  await emptyTrash(page);
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await page.goto(active);
  await expect(page.getByRole("heading", { name: "가격 자료만 지운 게임기" })).toBeVisible();
  await expect(page.getByTestId("trashed-prices-note")).toHaveCount(0);

  await page.getByRole("button", { name: /데모 보기/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "데모 모드" })).toBeVisible();
  await page.goto("/trash");
  await expect(page.getByText(demo, { exact: true })).toBeVisible();
});
