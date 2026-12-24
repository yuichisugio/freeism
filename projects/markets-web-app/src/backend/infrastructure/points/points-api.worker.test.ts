import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { HttpResponse } from "msw";
import { expect, it } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createPointsServer, problem } from "../../test/support/oauth-server.ts";
import { createAuth } from "../auth/auth.ts";
import { readPointsClients } from "../auth/oauth-client-config.ts";
import { createTokenCipher } from "../auth/token-cipher.ts";
import { PointsApi } from "./points-api.ts";
import { PointsTokens } from "./points-tokens.ts";

/**
 * 出品に使う、パッケージと評価軸の取得を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#エンドポイント
 */

const network = useMockNetwork();
const api = new PointsApi(
  new PointsTokens(drizzle(env.DB), readPointsClients(env), createTokenCipher(createAuth(env))),
);

/** 有効な連携と、Pointsの代わりを用意する。 */
async function setUp() {
  const points = createPointsServer();
  network.use(...points.handlers);
  const { id: userId } = await createUser();
  const connection = await pointsConnectionFactory.create({
    userId,
    accessTokenExpiresAt: new Date(Date.now() + 600_000),
  });
  return { points, connectionId: connection.id };
}

const ITEM = {
  id: "item-1",
  name: "品目",
  isPublic: true,
  status: "ACTIVE",
  calculation: [
    {
      evaluationCriterionId: "criterion-1",
      weight: 3,
      minimumUnit: "0.5",
      status: "INACTIVE",
      buyNowEnabled: false,
      isPublic: false,
      anonymized: true,
      name: "匿名",
    },
  ],
};

/** パッケージ`item-1`と評価軸`item-1`を、この順に取得する。 */
const KEYS = [
  { type: "POINT_PACKAGE", id: "item-1" },
  { type: "EVALUATION_CRITERION", id: "item-1" },
] as const;
const PACKAGE_PATH = "/api/v1/point-packages/item-1";
const CRITERION_PATH = "/api/v1/evaluation-criteria/item-1";

/** 成功の応答を作る。 */
function success(name: string) {
  return HttpResponse.json({ data: { ...ITEM, name, version: 1 }, meta: {} });
}

it("パッケージと評価軸の現在の詳細と計算情報を、指定した順に返す", async () => {
  const { points, connectionId } = await setUp();
  network.use(
    points.resource("QUERY", PACKAGE_PATH, ({ body }) => {
      expect(body).toEqual({});
      return success("パッケージ");
    }),
    points.resource("QUERY", CRITERION_PATH, () => success("評価軸")),
  );

  expect(await api.getItems(connectionId, KEYS)).toEqual({
    outcome: "SUCCEEDED",
    data: [
      { outcome: "SUCCEEDED", data: { ...ITEM, name: "パッケージ" } },
      { outcome: "SUCCEEDED", data: { ...ITEM, name: "評価軸" } },
    ],
  });
});

it("見つからない項目と展開の上限を超えたパッケージを、項目ごとに区別して返す", async () => {
  const { points, connectionId } = await setUp();
  network.use(
    points.resource("QUERY", PACKAGE_PATH, () => problem(409, "POINT_PACKAGE_LIMIT_EXCEEDED")),
    points.resource("QUERY", CRITERION_PATH, () => problem(404, "RESOURCE_NOT_FOUND")),
  );

  expect(await api.getItems(connectionId, KEYS)).toEqual({
    outcome: "SUCCEEDED",
    data: [{ outcome: "PACKAGE_LIMIT_EXCEEDED" }, { outcome: "ITEM_NOT_FOUND" }],
  });
});

it("並列の要求がどれも古いAccess Tokenで拒否されても、トークンを1回だけ更新して送り直す", async () => {
  const { points, connectionId } = await setUp();
  const respond = ({ accessToken }: { accessToken: string }) =>
    accessToken === points.issued[0]?.accessToken
      ? success("更新後")
      : problem(401, "INVALID_ACCESS_TOKEN");
  network.use(
    points.resource("QUERY", PACKAGE_PATH, respond),
    points.resource("QUERY", CRITERION_PATH, respond),
  );

  expect(await api.getItems(connectionId, KEYS)).toMatchObject({
    outcome: "SUCCEEDED",
    data: [{ data: { name: "更新後" } }, { data: { name: "更新後" } }],
  });
  expect(points.tokenRequests).toHaveLength(1);
});

it.each([
  ["認可の確定失効", () => problem(403, "ACCOUNT_CLOSED"), { outcome: "LINK_REQUIRED" }],
  ["一時的な障害", () => problem(500, "INTERNAL_ERROR"), { outcome: "UNAVAILABLE" }],
])("1件でも%sになれば、全体をその失敗とする", async (_name, respond, expected) => {
  const { points, connectionId } = await setUp();
  network.use(
    points.resource("QUERY", PACKAGE_PATH, () => success("パッケージ")),
    points.resource("QUERY", CRITERION_PATH, respond),
  );

  expect(await api.getItems(connectionId, KEYS)).toMatchObject(expected);
});
