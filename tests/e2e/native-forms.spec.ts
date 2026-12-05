import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("브라우저 기본 폼 제출로 데모를 열고 실제 모드로 돌아온다", async ({ page }) => {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const [response] = await Promise.all([
    page.waitForResponse(res => res.request().isNavigationRequest() && res.request().method() === "POST"),
    page.getByRole("button", { name: "가상 데이터로 둘러보기(데모 보기)", exact: true }).click(),
  ]);
  expect({ origin: await response.request().headerValue("origin"), status: response.status() }).toEqual({ origin, status: 303 });
  await expect(page.getByText("데모 모드", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "실제 사용으로 돌아가기" }).click();
  await expect(page.getByRole("button", { name: "가상 데이터로 둘러보기(데모 보기)", exact: true })).toBeVisible();
});

test("다른 출처로 가는 일반 링크에 앱의 주소가 전달되지 않는다", async ({ page }) => {
  await page.goto("/settings?sample=private");
  const target = new URL("/sample-listing", page.url());
  target.hostname = target.hostname === "localhost" ? "127.0.0.1" : "localhost";
  await page.route(target.href, route => route.fulfill({ contentType: "text/plain", body: "예시 매물" }));
  // 개별 링크의 noreferrer 없이 페이지의 기본 정책만 확인한다.
  await page.evaluate(href => {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = "예시 매물 열기";
    document.body.append(link);
  }, target.href);
  const [outgoing] = await Promise.all([
    page.waitForRequest(target.href),
    page.getByRole("link", { name: "예시 매물 열기" }).click(),
  ]);
  expect(await outgoing.headerValue("referer")).toBeNull();
});
