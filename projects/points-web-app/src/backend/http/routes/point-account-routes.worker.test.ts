import { describe, expect, it } from "vite-plus/test";

import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { signInAsClosedUser, signInAsNewUser } from "../../test/support/oauth-login";
import { insertAmountVisibility, insertPointAccount } from "../../test/support/point-ledger";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, type UserRowState } from "../../test/support/user-rows";

/**
 * 本人の残高一覧を、本文`{}`のQUERYで取得する。
 */
function queryBalances(browser: TestBrowser) {
  return browser.fetch("/api/v1/me/point-balances", {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/**
 * 本人の残高一覧で、取得する口座の範囲・並び順と、認証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 */
describe("本人の残高一覧", () => {
  it("0・負の額と非公開・停止中の軸を含む本人の全口座を、評価軸ID昇順で全桁の残高と現在の最小単位とともに返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const axisOf = (suffix: string, settings: object = {}) =>
      insertEvaluationCriterion({
        id: `${prefix}-${suffix}`,
        name: `軸${suffix}`,
        updatedByUserId: userId,
        ...settings,
      });
    const stopped = await axisOf("3", { status: "INACTIVE", isPublic: false });
    const negative = await axisOf("1", { minimumUnits: ["0.0001", "0.5"] });
    const zero = await axisOf("2");
    const othersOnly = await axisOf("4");
    await insertPointAccount({
      userId,
      evaluationCriterionId: negative,
      balance: "-123456789012345678901234567890.1234",
    });
    await insertPointAccount({ userId, evaluationCriterionId: zero });
    await insertPointAccount({ userId, evaluationCriterionId: stopped, balance: "7.25" });
    await insertPointAccount({ userId: other, evaluationCriterionId: othersOnly, balance: "1" });

    const response = await queryBalances(browser);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          evaluationCriterionId: negative,
          name: "軸1",
          status: "ACTIVE",
          minimumUnit: "0.5",
          balance: "-123456789012345678901234567890.1234",
        },
        {
          evaluationCriterionId: zero,
          name: "軸2",
          status: "ACTIVE",
          minimumUnit: "1",
          balance: "0",
        },
        {
          evaluationCriterionId: stopped,
          name: "軸3",
          status: "INACTIVE",
          minimumUnit: "1",
          balance: "7.25",
        },
      ],
      meta: { requestId: expect.stringMatching(/^req_/) },
    });
  });

  it("口座のない本人には、空の一覧を返す", async () => {
    const { browser } = await signInAsNewUser();

    const response = await queryBalances(browser);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual([]);
  });

  it("未ログインの取得は、401 AUTHENTICATION_REQUIRED とDPoPのチャレンジを返す", async () => {
    const response = await queryBalances(createTestBrowser());

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('DPoP algs="EdDSA"');
    expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });

  it("退会済みの本人の取得は、403 ACCOUNT_CLOSED を返す", async () => {
    const { browser } = await signInAsClosedUser();

    const response = await queryBalances(browser);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });
});

/**
 * バッジを表示できる利用者と口座を用意する。
 * プロフィール全体とポイント一覧を公開し、公開の評価軸の残高・累計評価額を公開する。
 */
async function insertBadgeAccount({
  user = {},
  criterion = {},
  visibility = {},
}: {
  user?: UserRowState;
  criterion?: { isPublic?: boolean };
  visibility?: { isBalancePublic?: boolean; isEvaluationTotalPublic?: boolean };
} = {}) {
  const userId = await insertUser({ isProfilePublic: true, isPointListPublic: true, ...user });
  const evaluationCriterionId = await insertEvaluationCriterion({
    name: "Code Review",
    updatedByUserId: userId,
    ...criterion,
  });
  await insertPointAccount({
    userId,
    evaluationCriterionId,
    balance: "1234.5",
    evaluationTotal: "-123456789012345678901234567890.1234",
  });
  await insertAmountVisibility({
    userId,
    evaluationCriterionId,
    isBalancePublic: true,
    isEvaluationTotalPublic: true,
    ...visibility,
  });
  return { userId, evaluationCriterionId };
}

/**
 * バッジのJSONを、認証なしで取得する。
 */
function getBadge(userId: string, evaluationCriterionId: string, query = "") {
  return createTestBrowser().fetch(
    `/api/v1/users/${userId}/points/${evaluationCriterionId}/badge${query}`,
  );
}

/**
 * バッジのJSONで、指標の選び方と公開条件を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#get-apiv1usersuseridpointsevaluationcriterionidbadge
 */
describe("バッジ", () => {
  it("指標を省略すると累計評価額を、Shields.ioの形式で全桁を3桁区切りにして返す", async () => {
    const { userId, evaluationCriterionId } = await insertBadgeAccount();

    const response = await getBadge(userId, evaluationCriterionId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      schemaVersion: 1,
      label: "Code Review evaluation total",
      message: "-123,456,789,012,345,678,901,234,567,890.1234",
    });
  });

  it("BALANCEを指定すると残高を返す", async () => {
    const { userId, evaluationCriterionId } = await insertBadgeAccount({
      visibility: { isEvaluationTotalPublic: false },
    });

    const response = await getBadge(userId, evaluationCriterionId, "?metric=BALANCE");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      schemaVersion: 1,
      label: "Code Review balance",
      message: "1,234.5",
    });
  });

  it.each([
    ["指定した金額が非公開", { visibility: { isEvaluationTotalPublic: false } }, ""],
    ["残高の指定で残高が非公開", { visibility: { isBalancePublic: false } }, "?metric=BALANCE"],
    ["評価軸が非公開", { criterion: { isPublic: false } }, ""],
    ["プロフィール全体が非公開", { user: { isProfilePublic: false } }, ""],
    ["ポイント一覧が非公開", { user: { isPointListPublic: false } }, ""],
    ["退会済み", { user: { pointsStatus: "CLOSED" } }, ""],
  ] satisfies [string, Parameters<typeof insertBadgeAccount>[0], string][])(
    "%sなら、404 RESOURCE_NOT_FOUND をProblem Detailsで返す",
    async (_, settings, query) => {
      const { userId, evaluationCriterionId } = await insertBadgeAccount(settings);

      const response = await getBadge(userId, evaluationCriterionId, query);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe("application/problem+json");
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    },
  );

  it("口座のない評価軸と、存在しない利用者は、404 RESOURCE_NOT_FOUND を返す", async () => {
    const { userId } = await insertBadgeAccount();
    const unheld = await insertEvaluationCriterion({ updatedByUserId: userId });

    for (const response of [
      await getBadge(userId, unheld),
      await getBadge("missing-user-id", unheld),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    }
  });

  it("不正な指標は、422 VALIDATION_FAILED を返す", async () => {
    const { userId, evaluationCriterionId } = await insertBadgeAccount();

    const response = await getBadge(userId, evaluationCriterionId, "?metric=TOTAL");

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
