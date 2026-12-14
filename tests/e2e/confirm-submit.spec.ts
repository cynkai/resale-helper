import { expect, test as base, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { openDb } from "../../src/lib/db/client";
import { items } from "../../src/lib/db/schema";

const name = "삭제 확인용 게임기";
const test = base.extend<{ itemPath: string }>({
  itemPath: async ({}, runTest) => {
    const { db, close } = openDb("data/e2e.db");
    try {
      const { id } = db.insert(items).values({ name, category: "CONSOLE", condition: "GOOD" }).returning({ id: items.id }).get();
      try {
        await runTest(`/items/${id}`);
      } finally {
        db.delete(items).where(eq(items.id, id)).run();
      }
    } finally {
      close();
    }
  },
});

async function addPhoto(page: Page, itemPath: string) {
  await page.goto(itemPath);
  const buffer = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#7292c5" } }).png().toBuffer();
  await page.locator("#photo-files").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: "사진 올리기" }).click();
  await expect(page.getByTestId("photo-count")).toHaveText("1/20장");
}

test("사진 삭제 확인 창에서 취소하면 그대로 두고 수락하면 지운다", async ({ page, itemPath }) => {
  await addPhoto(page, itemPath);
  const remove = page.getByTestId("photo-list").getByRole("button", { name: "삭제", exact: true });
  const messages: string[] = [];
  page.on("dialog", dialog => {
    messages.push(dialog.message());
    return messages.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await remove.click();
  expect(messages).toEqual([expect.stringContaining("되돌릴 수 없습니다")]);
  await page.reload();
  await expect(page.getByTestId("photo-count")).toHaveText("1/20장");
  await remove.click();
  await expect(page.getByTestId("photo-count")).toHaveText("0/20장");
  expect(messages).toHaveLength(2);
});

for (const mode of ["스크립트 꺼짐", "스크립트 로드 실패", "스크립트 준비 중"]) {
  test(`${mode}에 사진 삭제를 펼쳐도 직접 확인하기 전에는 지우지 않는다`, async ({ page, browser, itemPath }) => {
    await addPhoto(page, itemPath);
    const other = await browser.newPage({ javaScriptEnabled: mode !== "스크립트 꺼짐" });
    const release = Promise.withResolvers<void>();
    await other.route("**/_next/static/chunks/*.js*", async route => {
      if (mode === "스크립트 로드 실패") return route.abort();
      await release.promise;
      await route.continue();
    });
    const requests: string[] = [];
    other.on("request", request => {
      if (request.method() === "POST") requests.push(request.url());
    });
    const loading = other.goto(page.url());
    const photos = other.getByTestId("photo-list");
    const summary = photos.locator("summary");
    const confirm = photos.getByRole("button", { name: "확인 후 삭제" });
    try {
      await summary.press("Enter");
      await expect(confirm).toBeVisible();
      await expect(photos).toContainText("되돌릴 수 없습니다");
      await summary.press("Enter");
      await expect(confirm).toBeHidden();
      await summary.click();
      await expect(confirm).toBeVisible();
      release.resolve();
      await loading;
      if (mode === "스크립트 준비 중") {
        await expect(other.getByRole("button", { name: "물건 삭제", exact: true })).toBeVisible();
        await expect(confirm).toBeVisible();
      }
      expect(requests).toHaveLength(0);
      await page.reload();
      await expect(page.getByTestId("photo-count")).toHaveText("1/20장");
      await confirm.press("Enter");
      await expect(other.getByTestId("photo-count")).toHaveText("0/20장");
      expect(requests).toHaveLength(1);
      await page.reload();
      await expect(page.getByTestId("photo-count")).toHaveText("0/20장");
    } finally {
      release.resolve();
      await loading;
      await other.close();
    }
  });
}

test.describe("모바일 기본 폼의 일괄 삭제", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  test("선택한 물건만 확인 후 휴지통으로 옮긴다", async ({ page, itemPath }) => {
    await page.goto(`/?q=${name}`);
    const bulk = page.getByTestId("bulk-items");
    await expect(bulk.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", new RegExp(`^${itemPath}(?:[?]|$)`));
    const toggle = bulk.locator("summary").filter({ hasText: "휴지통으로" });
    await expect(toggle).toBeHidden();
    await bulk.getByRole("checkbox", { name: `${name} 선택` }).check();
    const posts: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST") posts.push(request.url());
    });
    await toggle.click();
    const confirm = bulk.getByRole("button", { name: "확인 후 휴지통으로" });
    await expect(confirm).toBeVisible();
    await toggle.click();
    await expect(confirm).toBeHidden();
    await toggle.click();
    expect(posts).toHaveLength(0);
    await confirm.click();
    await expect(page.getByTestId("bulk-items-notice")).toContainText("물건 1개를 휴지통으로 옮겼습니다");
    expect(posts).toHaveLength(1);
  });
});
