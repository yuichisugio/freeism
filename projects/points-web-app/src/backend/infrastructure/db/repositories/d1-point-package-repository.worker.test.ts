import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  expandPointPackage,
  expandRegisteredPointPackages,
  type PointPackageExpansionRoot,
} from "../../../domain/point-packages/point-package-expansion";
import { signInAsNewUser } from "../../../test/support/oauth-login";
import {
  insertAxisVersion,
  insertPublicAxes,
  insertPublicPackage,
} from "../../../test/support/point-packages";
import { D1PointPackageRepository } from "./d1-point-package-repository";

let x: string;
let y: string;
let child: string;
let root: PointPackageExpansionRoot;

// 子パッケージは、時刻0に「X」、100に「X・Y」、200に停止、300に「Y」のバージョンを持つ。
beforeEach(async () => {
  const { userId } = await signInAsNewUser();
  [x, y] = (await insertPublicAxes(userId, 2)) as [string, string];
  child = await insertPublicPackage(userId, [x]);
  await insertAxisVersion(child, [x, y], 100);
  await insertAxisVersion(child, [x, y], 200, "INACTIVE");
  await insertAxisVersion(child, [y], 300);
  root = {
    id: "root",
    status: "ACTIVE",
    components: [
      { type: "AXIS", id: x, weight: 1 },
      { type: "PACKAGE", id: child, weight: 1 },
    ],
  };
});

const repository = () => new D1PointPackageRepository(drizzle(env.DB));

/**
 * D1に保存したバージョンを読み出し先として、基準時刻の時点の構成で展開することを確かめる。
 * 段階3の分配では、過去の基準時刻と停止経路の除外を指定して展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 * @see ../../../domain/point-packages/point-package-expansion.test.ts
 */
describe("D1のバージョンを使う展開", () => {
  it.each([
    [0, false, 1, 0],
    [99, false, 1, 0],
    [100, false, 3, 1],
    [250, false, 3, 1],
    [250, true, 1, 0],
    [300, true, 1, 1],
  ])(
    "基準時刻%iで停止経路の除外が%sなら、その時点で最新のバージョンで展開する",
    async (referenceAt, excludesInactivePackages, xWeight, yWeight) => {
      const result = await expandPointPackage(repository(), root, {
        referenceAt,
        excludesInactivePackages,
      });

      const expected = [
        { evaluationCriterionId: x, weight: xWeight },
        { evaluationCriterionId: y, weight: yWeight },
      ].filter(({ weight }) => weight > 0);
      expect(result).toEqual({ ok: true, weights: expected });
    },
  );

  it("登録した全パッケージの展開でも、基準時刻の時点のバージョンと停止経路の除外を使う", async () => {
    const targets = [{ pointPackageId: child, weight: 1 }];

    const active = await expandRegisteredPointPackages(repository(), targets, {
      referenceAt: 100,
      excludesInactivePackages: true,
    });
    const inactive = await expandRegisteredPointPackages(repository(), targets, {
      referenceAt: 200,
      excludesInactivePackages: true,
    });

    expect(active).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: x, weight: 1 },
        { evaluationCriterionId: y, weight: 1 },
      ],
    });
    expect(inactive).toEqual({ ok: true, weights: [] });
  });

  it("基準時刻の時点でバージョンがない子パッケージは、例外にする", async () => {
    await expect(
      expandPointPackage(repository(), root, { referenceAt: -1, excludesInactivePackages: false }),
    ).rejects.toThrow("Child point package has no effective version.");
  });

  it("構成は、指定した件数までだけ読む", async () => {
    const [version] = await repository().listEffectiveVersions([child], 100);

    const components = await repository().listComponents([version!.id], 1);

    expect(components).toHaveLength(1);
  });
});
