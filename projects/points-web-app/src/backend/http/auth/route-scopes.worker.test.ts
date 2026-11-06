import { inspectRoutes } from "hono/dev";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { createApp } from "../../app";
import { commitCsv, csvTextOf, previewCsv } from "../../test/support/csv-imports";
import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import {
  authorizeDpopAccess,
  type DpopAccess,
  routeAppOriginToWorker,
} from "../../test/support/oauth-clients";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";

/**
 * 経路の認証の種類。
 * `points:*`は、そのscopeのOAuth認証かCookieセッションを求める。
 * `OPTIONAL_READ`は任意の本人認証で、OAuthでは`points:read`があれば本人として扱う。
 * `COOKIE_SESSION`はCookieセッションだけを受け付け、`PUBLIC`は本人認証を使わない。
 * `BODY_TOKENS`は共通の本人認証を使わず、本文の各落札者のAccess Tokenで`points:edit`を確かめる。
 */
type RouteAuthorization =
  | "points:read"
  | "points:edit"
  | "points:admin"
  | "OPTIONAL_READ"
  | "COOKIE_SESSION"
  | "PUBLIC"
  | "BODY_TOKENS";

/**
 * Points独自APIの全経路の認証の分類表。
 * 経路を足したら、ここにも足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
const ROUTE_AUTHORIZATIONS: readonly (readonly [string, string, RouteAuthorization])[] = [
  ["QUERY", "/api/v1/me/closure/preview", "COOKIE_SESSION"],
  ["POST", "/api/v1/me/closure", "COOKIE_SESSION"],
  ["QUERY", "/api/v1/me/reopening/preview", "COOKIE_SESSION"],
  ["POST", "/api/v1/me/reopening", "COOKIE_SESSION"],
  ["QUERY", "/api/v1/oauth-clients", "COOKIE_SESSION"],
  ["POST", "/api/v1/oauth-clients", "COOKIE_SESSION"],
  ["PATCH", "/api/v1/oauth-clients/:clientId", "COOKIE_SESSION"],
  ["DELETE", "/api/v1/oauth-clients/:clientId", "COOKIE_SESSION"],
  ["POST", "/api/v1/oauth-clients/:clientId/admins", "COOKIE_SESSION"],
  ["DELETE", "/api/v1/oauth-clients/:clientId/admins/:userId", "COOKIE_SESSION"],
  ["QUERY", "/api/v1/search", "OPTIONAL_READ"],
  ["QUERY", "/api/v1/users/:userId", "OPTIONAL_READ"],
  ["QUERY", "/api/v1/users/:userId/history", "OPTIONAL_READ"],
  ["QUERY", "/api/v1/evaluation-criteria/:evaluationCriterionId", "OPTIONAL_READ"],
  ["QUERY", "/api/v1/evaluation-criteria/:evaluationCriterionId/exchange-rates", "OPTIONAL_READ"],
  ["QUERY", "/api/v1/point-packages/:pointPackageId", "OPTIONAL_READ"],
  ["GET", "/api/v1/users/:userId/points/:evaluationCriterionId/badge", "PUBLIC"],
  ["POST", "/api/v1/settlement-debits", "BODY_TOKENS"],
  ["QUERY", "/api/v1/me/point-balances", "points:read"],
  ["QUERY", "/api/v1/accounts-connections", "points:read"],
  ["QUERY", "/api/v1/evaluation-criteria/:evaluationCriterionId/evaluations", "points:read"],
  ["QUERY", "/api/v1/me/notifications", "points:read"],
  ["QUERY", "/api/v1/me/notifications/:notificationId", "points:read"],
  ["QUERY", "/api/v1/announcements", "points:read"],
  ["QUERY", "/api/v1/me/data-export", "points:read"],
  ["PATCH", "/api/v1/users/:userId", "points:edit"],
  ["POST", "/api/v1/evaluation-criteria", "points:edit"],
  ["POST", "/api/v1/point-packages", "points:edit"],
  ["QUERY", "/api/v1/me/exchanges/preview", "points:edit"],
  ["POST", "/api/v1/me/exchanges", "points:edit"],
  ["QUERY", "/api/v1/me/transfers/preview", "points:edit"],
  ["POST", "/api/v1/me/transfers", "points:edit"],
  ["PUT", "/api/v1/me/auto-distribution-setting", "points:edit"],
  ["POST", "/api/v1/me/notifications/read-all", "points:edit"],
  ["PATCH", "/api/v1/me/notifications/:notificationId", "points:edit"],
  ["DELETE", "/api/v1/me/notifications/:notificationId", "points:edit"],
  ["QUERY", "/api/v1/me/settings-restores/preview", "points:edit"],
  ["POST", "/api/v1/me/settings-restores", "points:edit"],
  ["QUERY", "/api/v1/me/claims/preview", "points:edit"],
  ["POST", "/api/v1/me/claims", "points:edit"],
  ["QUERY", "/api/v1/csv-imports/evaluation-criteria/preview", "points:edit"],
  ["POST", "/api/v1/csv-imports/evaluation-criteria", "points:edit"],
  ["QUERY", "/api/v1/csv-imports/point-packages/preview", "points:edit"],
  ["POST", "/api/v1/csv-imports/point-packages", "points:edit"],
  ["QUERY", "/api/v1/csv-imports/transfers/preview", "points:edit"],
  ["POST", "/api/v1/csv-imports/transfers", "points:edit"],
  ["QUERY", "/api/v1/csv-imports/exchanges/preview", "points:edit"],
  ["POST", "/api/v1/csv-imports/exchanges", "points:edit"],
  ["PATCH", "/api/v1/evaluation-criteria/:evaluationCriterionId", "points:admin"],
  ["DELETE", "/api/v1/evaluation-criteria/:evaluationCriterionId", "points:admin"],
  ["POST", "/api/v1/evaluation-criteria/:evaluationCriterionId/admins", "points:admin"],
  ["DELETE", "/api/v1/evaluation-criteria/:evaluationCriterionId/admins/:userId", "points:admin"],
  [
    "QUERY",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings/preview",
    "points:admin",
  ],
  [
    "PATCH",
    "/api/v1/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings",
    "points:admin",
  ],
  ["PATCH", "/api/v1/exchange-rates", "points:admin"],
  ["QUERY", "/api/v1/direct-evaluations/preview", "points:admin"],
  ["POST", "/api/v1/direct-evaluations", "points:admin"],
  ["POST", "/api/v1/admin/accounts-connections", "points:admin"],
  ["PATCH", "/api/v1/admin/accounts-connections/:accountsConnectionId", "points:admin"],
  ["PATCH", "/api/v1/point-packages/:pointPackageId", "points:admin"],
  ["DELETE", "/api/v1/point-packages/:pointPackageId", "points:admin"],
  ["POST", "/api/v1/point-packages/:pointPackageId/admins", "points:admin"],
  ["DELETE", "/api/v1/point-packages/:pointPackageId/admins/:userId", "points:admin"],
  ["QUERY", "/api/v1/announcements/preview", "points:admin"],
  ["POST", "/api/v1/announcements", "points:admin"],
  ["QUERY", "/api/v1/csv-imports/direct-evaluations/preview", "points:admin"],
  ["POST", "/api/v1/csv-imports/direct-evaluations", "points:admin"],
  ["QUERY", "/api/v1/csv-imports/monthly-evaluation-settings/preview", "points:admin"],
  ["POST", "/api/v1/csv-imports/monthly-evaluation-settings", "points:admin"],
  ["QUERY", "/api/v1/csv-imports/exchange-rates/preview", "points:admin"],
  ["POST", "/api/v1/csv-imports/exchange-rates", "points:admin"],
];

/**
 * 分類ごとに経路へ付ける、名前付きのミドルウェア。
 * `PUBLIC`と`BODY_TOKENS`は、どれも付けない。
 */
const MIDDLEWARE_NAMES: Record<RouteAuthorization, string | null> = {
  "points:read": "requireScope(points:read)",
  "points:edit": "requireScope(points:edit)",
  "points:admin": "requireScope(points:admin)",
  OPTIONAL_READ: "optionalReadScope",
  COOKIE_SESSION: "requireCookieSession",
  PUBLIC: null,
  BODY_TOKENS: null,
};

/**
 * 分類ごとの、未ログインの要求の401で示すチャレンジ。
 * `null`は、未ログインでも401にしない分類とする。
 */
const UNAUTHENTICATED_CHALLENGES: Record<RouteAuthorization, string | null> = {
  "points:read": 'DPoP algs="EdDSA"',
  "points:edit": 'DPoP algs="EdDSA"',
  "points:admin": 'DPoP algs="EdDSA"',
  OPTIONAL_READ: null,
  COOKIE_SESSION: 'Cookie realm="Points"',
  PUBLIC: null,
  BODY_TOKENS: null,
};

/**
 * 分類表の経路を、パスの変数を仮の値にした要求先にする。
 */
function pathOf(route: string): string {
  return route.replaceAll(/:([A-Za-z]+)/g, "$1-1");
}

/**
 * 分類表の経路へ、本文`{}`のJSONで要求する。
 * DELETEとGETは本文を付けない。
 */
function requestRoute(browser: TestBrowser, method: string, route: string): Promise<Response> {
  const hasBody = method !== "GET" && method !== "DELETE";
  return browser.fetch(pathOf(route), {
    method,
    ...(hasBody ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
  });
}

/**
 * 応答の`code`を読む。
 * 本文がJSONでなければ`null`とする。
 */
async function codeOf(response: Response): Promise<unknown> {
  const body = await response.json<{ code?: unknown }>().catch(() => null);
  return body?.code ?? null;
}

/**
 * 分類表と、Points独自APIに登録した経路とミドルウェアの組み合わせを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 */
describe("経路ごとのscopeの分類", () => {
  it("Points独自APIの全経路は分類表に載り、分類ごとの名前付きのミドルウェアを1つだけ付ける", () => {
    const routes = inspectRoutes(createApp()).filter(
      ({ path, method }) => path.startsWith("/api/v1/") && !path.endsWith("*") && method !== "ALL",
    );
    const middlewareNames = new Set(
      Object.values(MIDDLEWARE_NAMES).filter((name) => name !== null),
    );
    const actual = new Map<string, string[]>();
    for (const { method, path, name, isMiddleware } of routes) {
      const key = `${method} ${path}`;
      const names = actual.get(key) ?? [];
      if (isMiddleware && middlewareNames.has(name)) names.push(name);
      actual.set(key, names);
    }

    const expected = new Map(
      ROUTE_AUTHORIZATIONS.map(([method, path, authorization]) => {
        const name = MIDDLEWARE_NAMES[authorization];
        return [`${method} ${path}`, name === null ? [] : [name]];
      }),
    );
    expect(Object.fromEntries(actual)).toEqual(Object.fromEntries(expected));
  });
});

/**
 * 分類表の各経路を未ログインで呼び、本人認証を求める経路の一覧とチャレンジが分類表と合うことを確かめる。
 * 未ログインの回数制限は接続元IPごとに数えるため、経路ごとに別のブラウザで要求する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 */
describe("経路ごとの未ログインの要求", () => {
  it.each(ROUTE_AUTHORIZATIONS)(
    "未ログインの %s %s は、%s の分類どおりに401とチャレンジを返すか、401にしない",
    async (method, route, authorization) => {
      const response = await requestRoute(createTestBrowser(), method, route);

      expect(response.status).toBeLessThan(500);
      expect(response.status === 401 ? response.headers.get("www-authenticate") : null).toBe(
        UNAUTHENTICATED_CHALLENGES[authorization],
      );
    },
  );
});

/**
 * 分類表の各経路を、必要なscopeのないTokenとあるTokenで呼び、scopeの検査を確かめる。
 * 1つのクライアントへの要求が回数制限の枠を超えないよう、本人が業務scopeごとに別のクライアントを登録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("経路ごとのscopeの検査", () => {
  let accesses: Record<"points:read" | "points:edit" | "points:admin", DpopAccess>;

  beforeAll(async () => {
    const owner = await signInAsNewUser();
    accesses = {
      "points:read": await authorizeDpopAccess("openid points:read", owner),
      "points:edit": await authorizeDpopAccess("openid points:edit", owner),
      "points:admin": await authorizeDpopAccess("openid points:admin", owner),
    };
  });

  beforeEach(() => {
    // Workerが自分の`/api/auth/jwks`を取りに行く要求を、テスト用の入口へ回す。
    routeAppOriginToWorker();
  });

  /**
   * そのscopeを持たないTokenのうち、要求の偏りが小さくなるものを返す。
   */
  const lackingAccessOf = (scope: keyof typeof accesses) =>
    accesses[
      (
        {
          "points:read": "points:edit",
          "points:edit": "points:admin",
          "points:admin": "points:read",
        } as const
      )[scope]
    ];

  const scopedRoutes = ROUTE_AUTHORIZATIONS.flatMap(([method, route, authorization]) =>
    authorization.startsWith("points:")
      ? [[method, route, authorization as keyof typeof accesses] as const]
      : [],
  );

  it.each(scopedRoutes)(
    "%s %s は、%s のないTokenを403 INSUFFICIENT_SCOPEで拒否し、あるTokenは通す",
    async (method, route, scope) => {
      const lacking = await requestRoute(lackingAccessOf(scope).api, method, route);
      const granted = await requestRoute(accesses[scope].api, method, route);

      expect(lacking.status).toBe(403);
      expect(await codeOf(lacking)).toBe("INSUFFICIENT_SCOPE");
      expect(granted.status).not.toBe(401);
      expect(await codeOf(granted)).not.toBe("INSUFFICIENT_SCOPE");
    },
  );

  const optionalReadRoutes = ROUTE_AUTHORIZATIONS.filter(
    ([, , authorization]) => authorization === "OPTIONAL_READ",
  );

  it.each(optionalReadRoutes)(
    "公開の取得の %s %s は、points:read の有無によらずOAuthの要求を拒否しない",
    async (method, route) => {
      for (const access of [accesses["points:read"], accesses["points:edit"]]) {
        const response = await requestRoute(access.api, method, route);

        expect([401, 403]).not.toContain(response.status);
      }
    },
  );

  const cookieSessionRoutes = ROUTE_AUTHORIZATIONS.filter(
    ([, , authorization]) => authorization === "COOKIE_SESSION",
  );

  it.each(cookieSessionRoutes)(
    "Cookieセッションだけの %s %s は、OAuthの要求を401 AUTHENTICATION_REQUIRED とCookieのチャレンジで拒否する",
    async (method, route) => {
      const response = await requestRoute(accesses["points:read"].api, method, route);

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Cookie realm="Points"');
      expect(await codeOf(response)).toBe("AUTHENTICATION_REQUIRED");
    },
  );

  it("公開の取得は、points:read があれば本人の非公開のプロフィールを返し、なければ公開情報だけで扱う", async () => {
    const { userId } = accesses["points:read"];
    await updateUserRow(userId, { isProfilePublic: false });

    const withRead = await requestRoute(
      accesses["points:read"].api,
      "QUERY",
      `/api/v1/users/${userId}`,
    );
    const withoutRead = await requestRoute(
      accesses["points:edit"].api,
      "QUERY",
      `/api/v1/users/${userId}`,
    );

    expect(withRead.status).toBe(200);
    expect(withoutRead.status).toBe(404);
  });
});

/**
 * 評価軸のCSVの列名。
 */
const EVALUATION_CRITERION_COLUMNS = [
  "operation",
  "evaluationCriterionId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "minimumUnit",
  "transferEnabled",
  "exchangeEnabled",
  "buyNowEnabled",
  "autoDistributionMode",
  "relatedUrl",
] as const;

/**
 * パッケージのCSVの列名。
 */
const POINT_PACKAGE_COLUMNS = [
  "operation",
  "pointPackageId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "relatedUrl",
  "components",
] as const;

/**
 * CSVの本文を、各行の指定した列だけ値を入れて作る。
 */
function csvOf<C extends string>(
  columns: readonly C[],
  rows: Partial<Record<C, string>>[],
): string {
  return csvTextOf(
    columns,
    rows.map((cells) => columns.map((column) => cells[column] ?? "")),
  );
}

/**
 * 設定の復元と、評価軸・パッケージのCSVで、本文の検証のあとに確かめる`points:admin`を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
describe("管理者の権限を使う要素のpoints:admin", () => {
  beforeEach(() => {
    routeAppOriginToWorker();
  });

  /**
   * 本人が管理する評価軸と、`points:edit`だけのTokenと、`points:edit points:admin`のTokenを用意する。
   */
  async function setUpCriterionAdmin() {
    const owner = await signInAsNewUser();
    const criterionId = await createEvaluationCriterion(owner.browser);
    const editOnly = await authorizeDpopAccess("openid points:edit", owner);
    const editAndAdmin = await authorizeDpopAccess("openid points:edit points:admin", owner);
    return { owner, criterionId, editOnly: editOnly.api, editAndAdmin: editAndAdmin.api };
  }

  it("評価軸のCSVは、作成の行だけならpoints:editで受け付け、更新・削除の行を含めばpoints:adminも求める", async () => {
    const { criterionId, editOnly } = await setUpCriterionAdmin();
    const createOnly = csvOf(EVALUATION_CRITERION_COLUMNS, [
      { operation: "SAVE", name: "新しい評価軸", description: "説明" },
    ]);
    const withUpdate = csvOf(EVALUATION_CRITERION_COLUMNS, [
      { operation: "SAVE", name: "新しい評価軸", description: "説明" },
      { operation: "SAVE", evaluationCriterionId: criterionId, expectedVersion: "1", name: "更新" },
    ]);

    const created = await previewCsv(editOnly, "evaluation-criteria", createOnly);
    const updatePreview = await previewCsv(editOnly, "evaluation-criteria", withUpdate);
    const updateCommit = await commitCsv(
      editOnly,
      "evaluation-criteria",
      withUpdate,
      "0".repeat(64),
    );

    expect(created.status).toBe(200);
    for (const response of [updatePreview, updateCommit]) {
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe("INSUFFICIENT_SCOPE");
    }
  });

  it("パッケージのCSVは、削除の行を含めばpoints:adminも求め、points:adminがあれば受け付ける", async () => {
    const { editOnly, editAndAdmin } = await setUpCriterionAdmin();
    const withDelete = csvOf(POINT_PACKAGE_COLUMNS, [
      { operation: "DELETE", pointPackageId: "package-1", expectedVersion: "1" },
    ]);

    const lacking = await previewCsv(editOnly, "point-packages", withDelete);
    const granted = await previewCsv(editAndAdmin, "point-packages", withDelete);

    expect(lacking.status).toBe(403);
    expect(await codeOf(lacking)).toBe("INSUFFICIENT_SCOPE");
    expect(await codeOf(granted)).not.toBe("INSUFFICIENT_SCOPE");
  });

  it("設定の復元は、既存の評価軸を更新する要素か交換倍率を含めばpoints:adminも求め、作成だけならpoints:editで受け付ける", async () => {
    const { criterionId, editOnly, editAndAdmin } = await setUpCriterionAdmin();
    const criterion = { name: "復元する評価軸", description: "説明" };
    const restore = (browser: TestBrowser, settings: unknown, commit = false) =>
      commit
        ? sendJson(
            browser,
            "POST",
            "/api/v1/me/settings-restores",
            { formatVersion: 1, settings, validationHash: "0".repeat(64) },
            { "idempotency-key": crypto.randomUUID() },
          )
        : sendJson(browser, "QUERY", "/api/v1/me/settings-restores/preview", {
            formatVersion: 1,
            settings,
          });
    const updating = { evaluationCriteria: [{ id: criterionId, ...criterion }] };
    const rates = {
      exchangeRates: [
        {
          sourceEvaluationCriterionId: criterionId,
          targetEvaluationCriterionId: "criterion-other",
          multiplier: "1",
          status: "ACTIVE",
        },
      ],
    };

    const creating = await restore(editOnly, {
      evaluationCriteria: [{ id: "criterion-new", ...criterion }],
    });
    const rejected = [
      await restore(editOnly, updating),
      await restore(editOnly, updating, true),
      await restore(editOnly, rates),
    ];
    const granted = await restore(editAndAdmin, updating);

    expect(creating.status).toBe(200);
    for (const response of rejected) {
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe("INSUFFICIENT_SCOPE");
    }
    expect(granted.status).toBe(200);
  });
});
