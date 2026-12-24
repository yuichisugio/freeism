import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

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

describe.each([
  ["getPointPackage", "/api/v1/point-packages/item-1"],
  ["getEvaluationCriterion", "/api/v1/evaluation-criteria/item-1"],
] as const)("%s", (operation, path) => {
  it("現在の詳細と計算情報を返す", async () => {
    const { points, connectionId } = await setUp();
    network.use(
      points.resource("QUERY", path, ({ body }) => {
        expect(body).toEqual({});
        return HttpResponse.json({ data: { ...ITEM, version: 1 }, meta: {} });
      }),
    );

    expect(await api[operation](connectionId, "item-1")).toEqual({
      outcome: "SUCCEEDED",
      data: ITEM,
    });
  });

  it("名義から見つからなければ、障害と区別して返す", async () => {
    const { points, connectionId } = await setUp();
    network.use(points.resource("QUERY", path, () => problem(404, "RESOURCE_NOT_FOUND")));

    expect(await api[operation](connectionId, "item-1")).toEqual({ outcome: "ITEM_NOT_FOUND" });
  });
});

it("展開の上限を超えたパッケージを、障害と区別して返す", async () => {
  const { points, connectionId } = await setUp();
  network.use(
    points.resource("QUERY", "/api/v1/point-packages/item-1", () =>
      problem(409, "POINT_PACKAGE_LIMIT_EXCEEDED"),
    ),
  );

  expect(await api.getPointPackage(connectionId, "item-1")).toEqual({
    outcome: "PACKAGE_LIMIT_EXCEEDED",
  });
});
