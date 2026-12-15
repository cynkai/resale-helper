import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";

async function registerItem(page: Page, name: string) {
  await page.goto("/items/new");
  await page.locator("#category").selectOption("CONSOLE");
  await page.locator("#name").fill(name);
  await page.locator("#condition").selectOption("GOOD");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page).toHaveURL(/\/items\/\d+$/);
  const itemPath = new URL(page.url()).pathname;
  return { itemPath, itemId: Number(itemPath.split("/").pop()) };
}

/** 가로 픽셀에 EXIF 방향 6(세로로 돌려 보기)과 촬영 위치·기기 정보를 붙인 휴대전화 사진 */
async function phonePhoto(file: string) {
  const data = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#2a6fdb" } })
    .jpeg({ quality: 90 })
    .withExif({
      IFD0: { Make: "TestPhoneMaker", Model: "TP-1" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "37/1 33/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "126/1 58/1 0/1" },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  fs.writeFileSync(file, data);
  return file;
}

async function upload(page: Page, files: string | string[]) {
  await page.locator("#photo-files").setInputFiles(files);
  await page.getByRole("button", { name: "사진 올리기" }).click();
  await expect(page.getByRole("button", { name: "사진 올리기" })).toBeEnabled();
}

async function smallPhoto(index: number) {
  return {
    name: `photo-${index}.png`,
    mimeType: "image/png",
    buffer: await sharp({ create: { width: 30 + index, height: 16, channels: 3, background: "#7799bb" } }).png().toBuffer(),
  };
}

test("사진 기본 폼에서 빈 제출·손상·중복·정상 사진을 구분하고 이번 결과만 보여 준다", async ({ page, browser }) => {
  await registerItem(page, "기본 폼 사진 확인");
  const native = await browser.newPage({ javaScriptEnabled: false });
  try {
    await native.goto(page.url());
    const field = native.locator("#photo-files");
    const submit = native.getByRole("button", { name: "사진 올리기" });
    const status = native.getByTestId("photo-upload-status");
    await expect(native.locator("#photo-files-hint")).toContainText("합계 20MB 이하");
    await submit.click();
    await expect(status).toContainText("올릴 사진을 골라 주세요.");
    const broken = { name: "손상.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") };
    await field.setInputFiles(broken);
    await submit.click();
    await expect(status).toContainText("손상.jpg — JPEG·PNG·WebP 사진만 올릴 수 있습니다.");
    await expect(native.getByTestId("photo-count")).toHaveText("0/20장");

    const first = await smallPhoto(1);
    await field.setInputFiles([first, broken, first, await smallPhoto(2)]);
    await submit.click();
    await expect(status).toContainText("사진 2장을 저장했습니다.");
    await expect(status).toContainText("이미 있는 사진 1장");
    await expect(status).toContainText("저장하지 못한 사진 1장");
    await expect(native.getByTestId("photo-list").getByRole("listitem")).toContainText(["31×16", "32×16"]);
    await field.setInputFiles([first, await smallPhoto(2)]);
    await submit.click();
    await expect(status).toHaveText("이 물건에 이미 있는 사진 2장은 건너뛰었습니다.");
    await expect(native.getByTestId("photo-count")).toHaveText("2/20장");
  } finally {
    await native.close();
  }
});

test("기본 폼에서 마지막 자리를 채운 경우와 다른 탭에서 이미 채운 경우의 남은 장수를 구분한다", async ({ page, browser }) => {
  await registerItem(page, "기본 폼 사진 한도");
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const native = await context.newPage();
    await native.goto(page.url());
    const field = native.locator("#photo-files");
    const submit = native.getByRole("button", { name: "사진 올리기" });
    const status = native.getByTestId("photo-upload-status");
    const photos = await Promise.all(Array.from({ length: 22 }, (_, i) => smallPhoto(i)));
    await field.setInputFiles(photos.slice(0, 19));
    await submit.click();
    await expect(status).toContainText("사진 19장을 저장했습니다.");
    const stale = await context.newPage();
    await stale.goto(page.url());
    await expect(stale.getByTestId("photo-count")).toHaveText("19/20장");
    await field.setInputFiles([photos[0]!, { name: "손상.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") }, ...photos.slice(19)]);
    await submit.click();
    await expect(native.getByTestId("photo-count")).toHaveText("20/20장");
    await expect(field).toHaveCount(0);
    await expect(status).toContainText("사진 1장을 저장했습니다.");
    await expect(status).toContainText("이미 있는 사진 1장");
    await expect(status).toContainText("손상.jpg");
    await expect(status).toContainText("고른 사진 중 2장은 올리지 않았습니다.");

    await stale.locator("#photo-files").setInputFiles(photos.slice(20));
    await stale.getByRole("button", { name: "사진 올리기" }).click();
    await expect(stale.getByTestId("photo-upload-status")).toHaveText("사진은 물건마다 20장까지라 고른 사진 중 2장은 올리지 않았습니다.");
    await expect(stale.getByTestId("photo-list").getByRole("listitem")).toHaveCount(20);
  } finally {
    await context.close();
  }
});

test("통신이 끊긴 사진부터 이어 올려 선택 순서와 앞선 검증 결과를 유지한다", async ({ page }) => {
  await registerItem(page, "사진 전송 재시도");
  const files = await Promise.all([1, 2, 3].map(smallPhoto));
  const field = page.locator("#photo-files");
  await field.setInputFiles([files[0]!, { name: "오류.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") }, ...files.slice(1)]);
  let posts = 0;
  await page.route(page.url(), route => {
    if (route.request().method() === "POST" && ++posts === 3) return route.abort();
    return route.continue();
  });
  await page.getByRole("button", { name: "사진 올리기" }).click();
  const status = page.getByTestId("photo-upload-status");
  await expect(status).toContainText("3번째 사진(photo-2.png)의 저장 여부를 확인할 수 없어");
  await expect(status).toContainText("그 뒤의 사진 1장은 올리지 않았습니다.");
  await expect(page.getByTestId("photo-count")).toHaveText("1/20장");
  expect(posts).toBe(3);
  expect(await field.evaluate((el: HTMLInputElement) => el.files?.length)).toBe(4);
  await page.getByRole("button", { name: "이어서 올리기" }).click();
  await expect(status).toContainText("사진 3장을 저장했습니다.");
  await expect(status).toContainText("저장하지 못한 사진 1장");
  await expect(status).toContainText("오류.jpg");
  await expect(status).not.toContainText("이미 있는 사진");
  expect(posts).toBe(5);
  await expect(page.getByTestId("photo-list").getByRole("listitem")).toContainText(["31×16", "32×16", "33×16"]);
  await expect(field).toHaveValue("");
});

for (const initial of [0, 19]) {
  test(`사진 ${initial + 1}번째 저장 후 응답만 끊겨도 중복 재시도로 목록과 장수를 갱신한다`, async ({ page }) => {
    test.setTimeout(60_000);
    await registerItem(page, `사진 ${initial + 1}번째 응답 확인`);
    const field = page.locator("#photo-files");
    const submit = page.getByRole("button", { name: "사진 올리기" });
    const status = page.getByTestId("photo-upload-status");
    if (initial) {
      await field.setInputFiles(await Promise.all(Array.from({ length: initial }, (_, i) => smallPhoto(i))));
      await submit.click();
      await expect(status).toContainText(`사진 ${initial}장을 저장했습니다.`, { timeout: 30_000 });
    }
    await field.setInputFiles(await smallPhoto(initial));
    let responseStatus: number | undefined;
    await page.route(page.url(), async route => {
      if (route.request().method() !== "POST") return route.continue();
      responseStatus = (await route.fetch()).status();
      await route.abort();
    }, { times: 1 });
    await submit.click();
    await expect(status).toContainText("저장 여부를 확인할 수 없어");
    await expect(status).not.toContainText("저장하지 못한 사진");
    expect(responseStatus).toBe(200);
    await page.getByRole("button", { name: "이어서 올리기" }).click();
    await expect(status).toContainText("이미 있는 사진 1장");
    await expect(page.getByTestId("photo-count")).toHaveText(`${initial + 1}/20장`);
    await expect(page.getByTestId("photo-list").getByRole("listitem")).toHaveCount(initial + 1);
    if (initial === 19) await expect(field).toHaveCount(0);
    else await expect(field).toHaveValue("");
  });
}

test("사진을 다시 고르면 중단 전 위치와 저장 건수를 새 선택에 적용하지 않는다", async ({ page }) => {
  await registerItem(page, "다른 사진 선택");
  const field = page.locator("#photo-files");
  await field.setInputFiles(await Promise.all([1, 2].map(smallPhoto)));
  let posts = 0;
  await page.route(page.url(), route => {
    if (route.request().method() === "POST" && ++posts === 2) return route.abort();
    return route.continue();
  });
  const submit = page.getByRole("button", { name: "사진 올리기" });
  const status = page.getByTestId("photo-upload-status");
  await submit.click();
  await expect(status).toContainText("2번째 사진");
  await field.setInputFiles(await smallPhoto(3));
  await expect(status).toBeEmpty();
  await submit.click();
  await expect(status).toContainText("사진 1장을 저장했습니다.");
  await expect(page.getByTestId("photo-list").getByRole("listitem")).toContainText(["31×16", "33×16"]);
});

test("올린 사진은 위치 정보를 지운 JPEG로 저장하고, 대표 사진·내려받기·삭제를 한다", async ({ page }, testInfo) => {
  const dir = testInfo.outputPath("photos");
  fs.mkdirSync(dir, { recursive: true });
  const phone = await phonePhoto(path.join(dir, "phone.jpg"));
  const screen = path.join(dir, "screen.png");
  fs.writeFileSync(screen, await sharp({ create: { width: 640, height: 480, channels: 4, background: "#ffcc00" } }).png().toBuffer());
  const fake = path.join(dir, "not-a-photo.jpg");
  fs.writeFileSync(fake, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  const { itemPath, itemId } = await registerItem(page, "사진을 올릴 게임기");
  await expect(page.getByTestId("photo-count")).toHaveText("0/20장");
  await upload(page, [phone, screen, fake]);
  const status = page.getByTestId("photo-upload-status");
  await expect(status).toContainText("사진 2장을 저장했습니다.");
  await expect(status).toContainText("not-a-photo.jpg — JPEG·PNG·WebP 사진만 올릴 수 있습니다.");
  const photos = page.getByTestId("photo-list").locator(":scope > li");
  await expect(photos).toHaveCount(2);
  await expect(page.getByTestId("photo-count")).toHaveText("2/20장");
  await expect(page.getByRole("link", { name: "사진 2", exact: true })).toBeVisible();
  await expect(page.getByTestId("listing-photos")).toContainText("판매글에 올릴 사진 2장");

  // 세로로 돌린 뒤 긴 변 2048px로 줄였고, 촬영 위치·기기 정보는 남지 않았다.
  const fullHref = (await photos.nth(0).getByRole("link", { name: /사진 1/ }).getAttribute("href"))!;
  const full = await page.request.get(fullHref);
  expect(full.status()).toBe(200);
  expect(full.headers()["content-type"]).toBe("image/jpeg");
  expect(full.headers()["cross-origin-resource-policy"]).toBe("same-origin");
  const body = await full.body();
  const meta = await sharp(body).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 1365, 2048]);
  expect(meta.exif).toBeUndefined();
  expect(body.includes(Buffer.from("TestPhoneMaker"))).toBe(false);
  await expect(photos.nth(0)).toContainText("1365×2048");
  // 같은 사진을 다시 확인하면 304
  const again = await page.request.get(fullHref, { headers: { "If-None-Match": full.headers()["etag"]! } });
  expect(again.status()).toBe(304);

  const download = page.waitForEvent("download");
  await photos.nth(0).getByRole("link", { name: "내려받기" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^item-${itemId}-photo-\\d+\\.jpg$`));
  const saved = fs.readFileSync((await file.path())!);
  expect((await sharp(saved).metadata()).exif).toBeUndefined();

  // 같은 사진은 다시 저장하지 않는다
  await upload(page, phone);
  await expect(status).toContainText("이 물건에 이미 있는 사진 1장은 건너뛰었습니다.");
  await expect(photos).toHaveCount(2);

  const secondId = (await photos.nth(1).getAttribute("data-testid"))!.replace("photo-", "");
  await photos.nth(1).getByRole("button", { name: "대표 사진으로" }).click();
  await expect(photos.nth(0)).toHaveAttribute("data-testid", `photo-${secondId}`);
  await expect(photos.nth(0)).toContainText("대표 사진");

  // 내 물건 목록에는 대표 사진이 작게 보인다
  await page.goto("/");
  const cover = page.locator("li", { hasText: "사진을 올릴 게임기" }).locator("img");
  await expect(cover).toHaveAttribute("src", `/api/items/${itemId}/photos/${secondId}?size=thumb`);
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);

  // 한 장 요약에도 사진이 들어간다
  await page.goto(`${itemPath}/summary`);
  await expect(page.getByTestId("summary-photos").locator("img")).toHaveCount(2);

  await page.goto(itemPath);
  page.once("dialog", (dialog) => void dialog.accept());
  await photos.nth(0).getByRole("button", { name: "삭제" }).click();
  await expect(photos).toHaveCount(1);
  await expect(page.getByTestId("photo-count")).toHaveText("1/20장");
  expect((await page.request.get(`/api/items/${itemId}/photos/${secondId}`)).status()).toBe(404);
});

test("10MB가 넘는 사진도 잘리지 않고 올라간다", async ({ page }, testInfo) => {
  const big = testInfo.outputPath("big.jpg");
  // 압축되지 않는 잡음 사진(약 15MB). 프록시가 요청 본문을 10MB에서 자르면 저장되지 않는다.
  const data = await sharp({ create: { width: 2800, height: 2000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
  expect(data.length).toBeGreaterThan(10 * 1024 * 1024);
  expect(data.length).toBeLessThan(20 * 1024 * 1024);
  fs.writeFileSync(big, data);

  await registerItem(page, "큰 사진을 올릴 물건");
  await upload(page, big);
  await expect(page.getByTestId("photo-upload-status")).toContainText("사진 1장을 저장했습니다.");
  await expect(page.getByTestId("photo-list").locator(":scope > li")).toContainText("2048×1463");
});

test("다른 모드·휴지통·다른 웹사이트에서는 사진을 내주지 않는다", async ({ page, context, baseURL }, testInfo) => {
  const phone = await phonePhoto(testInfo.outputPath("phone.jpg"));
  const { itemPath, itemId } = await registerItem(page, "격리를 확인할 물건");
  await upload(page, phone);
  const photo = page.getByTestId("photo-list").locator(":scope > li").first();
  const href = (await photo.getByRole("link", { name: /사진 1/ }).getAttribute("href"))!;
  expect((await page.request.get(href)).status()).toBe(200);
  expect((await page.request.get(href, { headers: { "Sec-Fetch-Site": "cross-site" } })).status()).toBe(403);

  await context.addCookies([{ name: "resale_mode", value: "demo", url: baseURL! }]);
  expect((await page.request.get(href)).status()).toBe(404);
  await context.clearCookies({ name: "resale_mode" });
  expect((await page.request.get(href)).status()).toBe(200);

  await page.goto(itemPath);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "물건 삭제" }).click();
  await expect(page.getByTestId("trashed-notice")).toBeVisible();
  expect((await page.request.get(href)).status()).toBe(404);
  await page.goto("/trash");
  await expect(page.getByTestId(`trashed-${itemId}`)).toContainText("사진 1장");
});

test("남은 자리는 저장된 사진만 차지하고 마지막 자리에서도 일괄 업로드 결과를 볼 수 있다", async ({ page, context }) => {
  test.setTimeout(60_000);
  const { itemPath } = await registerItem(page, "마지막 사진 자리 확인");
  const photos = await Promise.all(Array.from({ length: 21 }, async (_, index) => ({
    name: `photo-${index}.png`,
    mimeType: "image/png",
    buffer: await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: index * 12, g: 64, b: 128 } } }).png().toBuffer(),
  })));
  await page.locator("#photo-files").setInputFiles(photos.slice(0, 19));
  await page.getByRole("button", { name: "사진 올리기" }).click();
  await expect(page.getByTestId("photo-upload-status")).toContainText("사진 19장을 저장했습니다.", { timeout: 30_000 });

  const stale = await context.newPage();
  await stale.goto(itemPath);
  await expect(stale.getByTestId("photo-count")).toHaveText("19/20장");

  await page.locator("#photo-files").setInputFiles([
    { name: "메모.txt", mimeType: "text/plain", buffer: Buffer.from("메모") },
    photos[0]!, photos[19]!, photos[20]!,
  ]);
  await page.getByRole("button", { name: "사진 올리기" }).click();
  await expect(page.getByTestId("photo-count")).toHaveText("20/20장");
  const status = page.getByTestId("photo-upload-status");
  await expect(status).toContainText("사진 1장을 저장했습니다.");
  await expect(status).toContainText("이미 있는 사진 1장");
  await expect(status).toContainText("메모.txt");
  await expect(status).toContainText("고른 사진 중 1장은 올리지 않았습니다.");

  await stale.locator("#photo-files").setInputFiles(photos[20]!);
  await stale.getByRole("button", { name: "사진 올리기" }).click();
  await expect(stale.getByTestId("photo-count")).toHaveText("20/20장");
  await expect(stale.getByTestId("photo-upload-status")).toContainText("고른 사진 중 1장은 올리지 않았습니다.");
  await expect(stale.getByTestId("photo-list").locator(":scope > li")).toHaveCount(20);
});

test("대표 사진을 유지하면서 요약에 실을 사진 순서를 바꾸고 다른 탭의 변경을 확인한다", async ({ page, context }) => {
  const { itemPath, itemId } = await registerItem(page, "사진 순서를 고를 물건");
  const files = await Promise.all(["red", "blue", "green", "gray", "yellow"].map(async (color) => ({
    name: color + ".jpg", mimeType: "image/jpeg",
    buffer: await sharp({ create: { width: 32, height: 24, channels: 3, background: color } }).jpeg().toBuffer(),
  })));
  await page.locator("#photo-files").setInputFiles(files);
  await page.getByRole("button", { name: "사진 올리기" }).click();
  const cards = page.getByTestId("photo-list").getByRole("listitem");
  await expect(cards).toHaveCount(5);
  const ids = await cards.evaluateAll((rows) => rows.map(row => row.getAttribute("data-testid")!));
  const fifth = page.getByTestId(ids[4]!);
  const stale = await context.newPage();
  await stale.goto(itemPath);
  const staleCover = await context.newPage();
  await staleCover.goto(itemPath);
  const coverCandidate = staleCover.getByTestId(ids[3]!);
  const oldSecond = stale.getByTestId(ids[1]!);
  await oldSecond.getByLabel("새 순서").selectOption("4");

  await fifth.getByLabel("새 순서").selectOption("2");
  await fifth.getByRole("button", { name: "순서 적용" }).click();
  await expect(cards.nth(1)).toHaveAttribute("data-testid", ids[4]!);
  await expect(cards.first()).toContainText("대표 사진");

  await oldSecond.getByRole("button", { name: "순서 적용" }).click();
  await expect(oldSecond.getByRole("status")).toContainText("최신 순서");
  await expect(stale.getByTestId("photo-list").getByRole("listitem").nth(2)).toHaveAttribute("data-testid", ids[1]!);
  await stale.close();

  // 대표 사진 단축 버튼도 다른 탭에서 본 순서를 덮어쓰면 안 된다.
  await coverCandidate.getByRole("button", { name: "대표 사진으로" }).click();
  const coverCards = staleCover.getByTestId("photo-list").getByRole("listitem");
  await expect(coverCandidate.getByRole("status")).toContainText("최신 순서");
  await expect(coverCards.first()).toHaveAttribute("data-testid", ids[0]!);
  await expect(coverCards.nth(1)).toHaveAttribute("data-testid", ids[4]!);

  await page.goto(itemPath + "/summary");
  const expected = [ids[0], ids[4], ids[1], ids[2]].map(id => `/api/items/${itemId}/photos/${id!.slice(6)}?size=thumb`);
  const photos = page.getByTestId("summary-photos").getByRole("img");
  await expect(photos).toHaveCount(4);
  expect(await photos.evaluateAll(rows => rows.map(row => row.getAttribute("src")))).toEqual(expected);

  await coverCandidate.getByLabel("새 순서").selectOption("3");
  await coverCandidate.getByRole("button", { name: "대표 사진으로" }).click();
  await expect(coverCards.first()).toHaveAttribute("data-testid", ids[3]!);
  await expect(coverCards.nth(1)).toHaveAttribute("data-testid", ids[0]!);
  await staleCover.close();
});
