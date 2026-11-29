import { expect, test } from "@playwright/test";
import path from "node:path";

const fixtures = path.resolve("tests/e2e/fixtures");
const bookIsbn = "9780306406157";

// Chromium의 가상 카메라에 같은 책의 바코드를 담은 320×180 프레임을 공급한다.
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${path.join(fixtures, "isbn-camera.y4m")}`,
    ],
  },
});

test("사진에서 책 바코드를 읽고 사용자가 적용한 뒤에만 ISBN을 바꾼다", async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (["http:", "https:"].includes(url.protocol) &&
        (url.origin !== new URL(baseURL!).origin || req.method() !== "GET" || url.pathname.startsWith("/api/"))) {
      requests.push(`${req.method()} ${url.pathname}`);
    }
  });
  await page.goto("/items/new");
  const isbn = page.getByLabel("ISBN", { exact: true });
  await isbn.fill("9780131103627");
  await page.getByText("ISBN 바코드 읽기", { exact: true }).click();
  const photo = page.getByLabel("바코드 사진", { exact: true });
  const apply = page.getByRole("button", { name: "ISBN 입력란에 적용" });
  await photo.setInputFiles(path.join(fixtures, "ean13-4006381333931.png"));
  await expect(page.locator("details").getByRole("alert")).toContainText("ISBN 바코드를 찾지 못했습니다");
  await expect(apply).toHaveCount(0);
  await expect(isbn).toHaveValue("9780131103627");

  await photo.setInputFiles(path.join(fixtures, `ean13-${bookIsbn}.png`));
  await expect(apply).toBeVisible();
  await expect(isbn).toHaveValue("9780131103627");
  await apply.click();
  await expect(isbn).toHaveValue(bookIsbn);

  // 사진 중앙에는 일반 상품 코드가 있고, 그 위에 도서 ISBN이 인쇄돼 있다.
  await photo.setInputFiles(path.join(fixtures, "book-and-retail.png"));
  await expect(apply).toBeVisible();
  await expect(isbn).toHaveValue(bookIsbn);
  await apply.click();
  await expect(isbn).toHaveValue("9780131103627");
  expect(requests).toEqual([]);
});

test("도서 수정 화면에서 카메라로 ISBN을 읽고 카테고리를 바꾸면 카메라를 끈다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /데모 보기/ }).click();
  await page.getByRole("link", { name: /\(데모\) 가상 전공서/ }).click();
  await page.getByRole("link", { name: "물건 수정", exact: true }).click();
  await page.getByText("ISBN 바코드 읽기", { exact: true }).click();
  const start = page.getByRole("button", { name: "카메라 켜기" });
  const capture = page.getByRole("button", { name: "현재 화면 읽기" });
  await start.click();
  await expect(capture).toBeEnabled();
  await capture.click();
  const apply = page.getByRole("button", { name: "ISBN 입력란에 적용" });
  await apply.click();
  await expect(page.locator("#identifier")).toHaveValue(bookIsbn);

  await start.click();
  await expect(capture).toBeEnabled();
  const track = await page.locator("video").evaluateHandle((video) =>
    ((video as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0]!,
  );
  await expect.poll(() => track.evaluate((current) => current.readyState)).toBe("live");
  await page.locator("#category").selectOption("CONSOLE");
  await expect.poll(() => track.evaluate((current) => current.readyState)).toBe("ended");
  await track.dispose();
});

test("카메라 권한 거절 후 다시 요청한 권한이 늦게 도착해도 닫힌 스캐너가 카메라를 켜지 않는다", async ({ page }) => {
  await page.goto("/items/new");
  const cameraPermission = await page.evaluateHandle(() => {
    const media = navigator.mediaDevices;
    const getUserMedia = media.getUserMedia.bind(media);
    const acquiredTrack = Promise.withResolvers<MediaStreamTrack>();
    const permission = Promise.withResolvers<void>();
    let denyFirst = true;
    media.getUserMedia = async (constraints) => {
      if (denyFirst) {
        denyFirst = false;
        throw new DOMException("Permission denied", "NotAllowedError");
      }
      const stream = await getUserMedia(constraints);
      acquiredTrack.resolve(stream.getVideoTracks()[0]!);
      await permission.promise;
      return stream;
    };
    return { track: acquiredTrack.promise, grant: permission.resolve };
  });

  await page.getByText("ISBN 바코드 읽기", { exact: true }).click();
  const start = page.getByRole("button", { name: "카메라 켜기" });
  await start.click();
  await expect(page.locator("details").getByRole("alert")).toContainText("권한");
  await page.getByLabel("ISBN", { exact: true }).fill("9780131103627");
  await start.click();
  const track = await cameraPermission.evaluateHandle((pending) => pending.track);
  await page.getByText("ISBN 바코드 읽기", { exact: true }).click();
  await cameraPermission.evaluate((pending) => pending.grant());
  await expect.poll(() => track.evaluate((current) => current.readyState)).toBe("ended");
  await expect(page.getByLabel("ISBN", { exact: true })).toHaveValue("9780131103627");
  await track.dispose();
  await cameraPermission.dispose();
});
