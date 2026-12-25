import { describe, expect, it } from "vite-plus/test";

import { signInAsNewUser } from "../../test/support/oauth-login";
import { createTestBrowser, TestBrowser } from "../../test/support/test-browser";

/**
 * API共通の回数制限（同じ操作主体の枠。テストの設定では60秒60回）と、Better Authの回数制限の待機時間を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
describe("API共通の回数制限", () => {
  it("同じ本人の61回目の要求は、429 RATE_LIMITED と Retry-After: 60 を返し、別の本人は制限しない", async () => {
    const { browser: limited } = await signInAsNewUser();
    const { browser: other } = await signInAsNewUser();
    await waitForFreshRateLimitWindow();

    const statuses = await sendRepeatedly(60, () => limited.fetch("/api/v1/me/settings"));
    const exceeded = await limited.fetch("/api/v1/me/settings");
    const otherResponse = await other.fetch("/api/v1/me/settings");

    expect(new Set(statuses)).toEqual(new Set([404]));
    expect(exceeded.status).toBe(429);
    expect(exceeded.headers.get("retry-after")).toBe("60");
    expect(await exceeded.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(otherResponse.status).toBe(404);
  }, 30_000);

  it("Better Authの管理操作も同じ本人の枠で数え、超過はPointsのProblem Detailsで返す", async () => {
    const { browser } = await signInAsNewUser();
    await waitForFreshRateLimitWindow();

    await sendRepeatedly(30, () => browser.fetch("/api/v1/me/settings"));
    const managementStatuses = await sendRepeatedly(30, () =>
      browser.fetch("/api/auth/admin/list-users"),
    );
    const exceeded = await browser.fetch("/api/auth/admin/list-users");

    expect(new Set(managementStatuses)).toEqual(new Set([403]));
    expect(exceeded.status).toBe(429);
    expect(exceeded.headers.get("retry-after")).toBe("60");
    expect(await exceeded.json()).toMatchObject({ code: "RATE_LIMITED" });
  }, 30_000);

  it("OAuthの同意の管理も同じ本人の枠で数える", async () => {
    const { browser } = await signInAsNewUser();
    await waitForFreshRateLimitWindow();

    await sendRepeatedly(60, () => browser.fetch("/api/auth/oauth2/get-consents"));
    const exceeded = await Promise.all([
      browser.fetch("/api/auth/oauth2/get-consent?id=missing"),
      browser.fetch("/api/auth/oauth2/get-consents"),
      browser.postJson("/api/auth/oauth2/update-consent", { id: "missing", update: {} }),
      browser.postJson("/api/auth/oauth2/delete-consent", { id: "missing" }),
    ]);

    for (const response of exceeded) {
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ code: "RATE_LIMITED" });
    }
  }, 30_000);

  it("未ログインの公開の取得は、接続元IPごとに数える", async () => {
    // ほかのテストのブラウザと枠を共有しないよう、別の範囲のIPを使う。
    const limited = new TestBrowser("198.51.100.1");
    const other = new TestBrowser("198.51.100.2");
    await waitForFreshRateLimitWindow();

    await sendRepeatedly(60, () => queryPublicCriterion(limited));
    const exceeded = await queryPublicCriterion(limited);
    const otherResponse = await queryPublicCriterion(other);

    expect(exceeded.status).toBe(429);
    expect(otherResponse.status).toBe(404);
  }, 30_000);
});

describe("Better Authの回数制限", () => {
  it("Better Authが返す429に、所定の本文を保ったままRetry-Afterを付ける", async () => {
    const browser = createTestBrowser();
    const startSignIn = () =>
      browser.postJson("/api/auth/sign-in/social", { provider: "google", callbackURL: "/" });

    // ログインの開始は、同じ接続元IPから10秒に3回までとする標準の制限がある。
    await sendRepeatedly(3, startSignIn);
    const exceeded = await startSignIn();

    expect(exceeded.status).toBe(429);
    expect(exceeded.headers.get("retry-after")).toMatch(/^[1-9]\d*$/);
    expect(exceeded.headers.get("retry-after")).toBe(exceeded.headers.get("x-retry-after"));
    expect(await exceeded.json()).toEqual({
      message: "Too many requests. Please try again later.",
    });
  });

  it("Tokenの発行は、同じ接続元から60秒に20回を超えて受け付ける", async () => {
    const server = new TestBrowser("198.51.100.3");

    const statuses = await sendRepeatedly(25, () =>
      server.fetch("/api/auth/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "missing" }),
      }),
    );

    expect(statuses).not.toContain(429);
  }, 30_000);
});

// --------------------------------------------------

/**
 * 同じ要求を順に送り、応答の状態コードを返す。
 */
async function sendRepeatedly(count: number, send: () => Promise<Response>): Promise<number[]> {
  const statuses: number[] = [];
  for (let index = 0; index < count; index += 1) statuses.push((await send()).status);
  return statuses;
}

/**
 * 公開の取得として、評価軸の詳細を問い合わせる。
 */
function queryPublicCriterion(browser: TestBrowser): Promise<Response> {
  return browser.fetch("/api/v1/evaluation-criteria/criterion-1", {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/**
 * Rate Limiting bindingのローカルの模擬動作は、60秒の枠を時計の分の区切りで切り替える。
 * 61回の要求が途中で次の枠へまたがらないよう、枠の終わりの10秒間は次の枠まで待つ。
 */
async function waitForFreshRateLimitWindow(): Promise<void> {
  const remainingMs = 60_000 - (Date.now() % 60_000);
  if (remainingMs < 10_000) await scheduler.wait(remainingMs + 100);
}
