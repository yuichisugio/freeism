import { describe, expect, it } from "vite-plus/test";

import type { PointPackageComponent, PointPackageStatus } from "./point-package";
import {
  expandPointPackage,
  expandRegisteredPointPackages,
  type PointPackageVersionComponent,
  type PointPackageVersionHeader,
  type PointPackageVersionSource,
} from "./point-package-expansion";

/**
 * テストで保存済みとする、パッケージの1つのバージョン。
 */
interface StoredVersion {
  status?: PointPackageStatus;
  effectiveAt?: number;
  components: PointPackageComponent[];
}

/**
 * パッケージIDごとのバージョンから、展開に使う読み出し先を作る。
 * 読み出したパッケージIDを`loadedPackageIds`へ、構成の読み出しの件数の上限を`componentLimits`へ記録する。
 */
function sourceOf(packages: Record<string, StoredVersion[]>) {
  const loadedPackageIds: string[] = [];
  const componentLimits: number[] = [];
  const headers: PointPackageVersionHeader[] = [];
  const components: PointPackageVersionComponent[] = [];
  for (const [pointPackageId, versions] of Object.entries(packages)) {
    versions.forEach((version, index) => {
      const id = `${pointPackageId}-v${index}`;
      headers.push({
        id,
        pointPackageId,
        status: version.status ?? "ACTIVE",
        effectiveAt: version.effectiveAt ?? 0,
      });
      components.push(
        ...version.components.map((component) => ({ ...component, pointPackageVersionId: id })),
      );
    });
  }
  const source: PointPackageVersionSource = {
    listEffectiveVersions: async (pointPackageIds, referenceAt) => {
      loadedPackageIds.push(...pointPackageIds);
      return pointPackageIds.flatMap((pointPackageId) =>
        headers
          .filter(
            (header) =>
              header.pointPackageId === pointPackageId && header.effectiveAt <= referenceAt,
          )
          .toSorted((left, right) => right.effectiveAt - left.effectiveAt)
          .slice(0, 1),
      );
    },
    listComponents: async (versionIds, limit) => {
      componentLimits.push(limit);
      return components
        .filter((component) => versionIds.includes(component.pointPackageVersionId))
        .slice(0, limit);
    },
  };
  return { source, loadedPackageIds, componentLimits };
}

/**
 * 評価軸の構成要素を作る。
 */
function axis(id: string, weight: number): PointPackageComponent {
  return { type: "AXIS", id, weight };
}

/**
 * 子パッケージの構成要素を作る。
 */
function child(id: string, weight: number): PointPackageComponent {
  return { type: "PACKAGE", id, weight };
}

/**
 * 指定した件数の、割合1の評価軸の構成要素を作る。
 */
function axes(prefix: string, count: number): PointPackageComponent[] {
  return Array.from({ length: count }, (_, index) => axis(`${prefix}${index}`, 1));
}

const now = { referenceAt: 1_000, excludesInactivePackages: false };

/**
 * 子パッケージまで展開した評価軸の割合を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
describe("expandPointPackage", () => {
  it("評価軸だけの構成は、割合を最大公約数で正規化し、評価軸IDの順に返す", async () => {
    const { source } = sourceOf({});

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [axis("Y", 6), axis("X", 2)] },
      now,
    );

    expect(result).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: "X", weight: 1 },
        { evaluationCriterionId: "Y", weight: 3 },
      ],
    });
  });

  it("Pが「X1・子Q3」、Qが「X1・Y1」なら、経路の割合を掛けて同じ軸を合算し、X:Y＝5:3とする", async () => {
    const { source } = sourceOf({ Q: [{ components: [axis("X", 1), axis("Y", 1)] }] });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [axis("X", 1), child("Q", 3)] },
      now,
    );

    expect(result).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: "X", weight: 5 },
        { evaluationCriterionId: "Y", weight: 3 },
      ],
    });
  });

  it("複数階層の構成は、全階層の割合を掛け合わせる", async () => {
    const { source } = sourceOf({
      Q: [{ components: [axis("X", 1), child("R", 1)] }],
      R: [{ components: [axis("Y", 1), axis("Z", 3)] }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1)] },
      now,
    );

    // Xは1/2、Yは1/2×1/4＝1/8、Zは1/2×3/4＝3/8。
    expect(result).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: "X", weight: 4 },
        { evaluationCriterionId: "Y", weight: 1 },
        { evaluationCriterionId: "Z", weight: 3 },
      ],
    });
  });

  it("共通の子パッケージは一度だけ読み出し、各経路の割合の計算にはそれぞれ使う", async () => {
    const { source, loadedPackageIds } = sourceOf({
      Q: [{ components: [child("S", 1)] }],
      R: [{ components: [child("S", 1), axis("Y", 1)] }],
      S: [{ components: [axis("X", 1)] }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1), child("R", 1)] },
      now,
    );

    // Xは1/2＋1/2×1/2＝3/4、Yは1/4。
    expect(result).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: "X", weight: 3 },
        { evaluationCriterionId: "Y", weight: 1 },
      ],
    });
    expect(loadedPackageIds.toSorted()).toEqual(["Q", "R", "S"]);
  });

  it("辿る構成行は、展開するパッケージ自身の直接の構成を含めて1,000件まで許す", async () => {
    const { source } = sourceOf({
      Q: [{ components: axes("X", 997) }],
      R: [{ components: [axis("Y", 1)] }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1), child("R", 1)] },
      now,
    );

    expect(result.ok).toBe(true);
  });

  it("辿る構成行が1,000件を超えると、LIMIT_EXCEEDED とする", async () => {
    const { source } = sourceOf({
      Q: [{ components: axes("X", 997) }],
      R: [{ components: [axis("Y", 1), axis("Z", 1)] }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1), child("R", 1)] },
      now,
    );

    expect(result).toEqual({ ok: false, reason: "LIMIT_EXCEEDED" });
  });

  it("構成行は上限までの残り＋1件だけ読み出し、残りを超えた時点で LIMIT_EXCEEDED とする", async () => {
    const { source, componentLimits } = sourceOf({
      Q: [{ components: [child("R", 1), ...axes("X", 500)] }],
      R: [{ components: axes("Y", 600) }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1)] },
      now,
    );

    // 展開元の1件の後に、Qの501件を読むと、残りは498件になる。
    expect(componentLimits).toEqual([1_000, 499]);
    expect(result).toEqual({ ok: false, reason: "LIMIT_EXCEEDED" });
  });

  it("共通の子パッケージの構成行は、一度だけ数える", async () => {
    const { source } = sourceOf({
      Q: [{ components: [child("S", 1)] }],
      R: [{ components: [child("S", 1)] }],
      S: [{ components: axes("X", 996) }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [child("Q", 1), child("R", 1)] },
      now,
    );

    expect(result.ok).toBe(true);
  });

  it("展開後の割合が安全整数を超えると、LIMIT_EXCEEDED とする", async () => {
    const { source } = sourceOf({ Q: [{ components: [axis("Y", 1), axis("Z", 2)] }] });

    const result = await expandPointPackage(
      source,
      {
        id: "P",
        status: "ACTIVE",
        components: [axis("X", Number.MAX_SAFE_INTEGER - 1), child("Q", 1)],
      },
      now,
    );

    expect(result).toEqual({ ok: false, reason: "LIMIT_EXCEEDED" });
  });

  it("自己参照は、その直接の構成要素の位置とともに CYCLE_DETECTED とする", async () => {
    const { source } = sourceOf({});

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [axis("X", 1), child("P", 1)] },
      now,
    );

    expect(result).toEqual({ ok: false, reason: "CYCLE_DETECTED", componentIndex: 1 });
  });

  it("子パッケージを経由した間接的な循環は、CYCLE_DETECTED とする", async () => {
    const { source } = sourceOf({
      P: [{ components: [axis("X", 1)] }],
      Q: [{ components: [child("R", 1)] }],
      R: [{ components: [child("P", 1)] }],
    });

    const result = await expandPointPackage(
      source,
      { id: "P", status: "ACTIVE", components: [axis("X", 1), child("Q", 1)] },
      now,
    );

    expect(result).toEqual({ ok: false, reason: "CYCLE_DETECTED", componentIndex: 1 });
  });

  it("停止経路を除外するときは、停止中の子パッケージを通る経路を除き、残りの割合を正規化する", async () => {
    const { source } = sourceOf({
      Q: [{ status: "INACTIVE", components: [axis("X", 1), axis("Y", 1)] }],
    });
    const root = {
      id: "P",
      status: "ACTIVE",
      components: [axis("X", 1), child("Q", 3)],
    } as const;

    const excluded = await expandPointPackage(source, root, {
      ...now,
      excludesInactivePackages: true,
    });
    const included = await expandPointPackage(source, root, now);

    expect(excluded).toEqual({ ok: true, weights: [{ evaluationCriterionId: "X", weight: 1 }] });
    expect(included).toMatchObject({
      weights: [
        { evaluationCriterionId: "X", weight: 5 },
        { evaluationCriterionId: "Y", weight: 3 },
      ],
    });
  });

  it("停止経路を除外するときは、停止中の展開元のパッケージの全構成を除外する", async () => {
    const { source } = sourceOf({});

    const result = await expandPointPackage(
      source,
      { id: "P", status: "INACTIVE", components: [axis("X", 1)] },
      { ...now, excludesInactivePackages: true },
    );

    expect(result).toEqual({ ok: true, weights: [] });
  });
});

/**
 * 本人が登録した全パッケージをまとめて展開した評価軸の割合を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
 */
describe("expandRegisteredPointPackages", () => {
  it("登録したパッケージの配分割合を掛けて同じ軸を合算する", async () => {
    const { source } = sourceOf({
      Q: [{ components: [axis("X", 1)] }],
      R: [{ components: [axis("X", 1), axis("Y", 1)] }],
    });

    const result = await expandRegisteredPointPackages(
      source,
      [
        { pointPackageId: "Q", weight: 1 },
        { pointPackageId: "R", weight: 2 },
      ],
      now,
    );

    expect(result).toEqual({
      ok: true,
      weights: [
        { evaluationCriterionId: "X", weight: 2 },
        { evaluationCriterionId: "Y", weight: 1 },
      ],
    });
  });

  it("登録が0件なら、空の割合を返す", async () => {
    const { source } = sourceOf({});

    expect(await expandRegisteredPointPackages(source, [], now)).toEqual({ ok: true, weights: [] });
  });

  it("登録の行は数えず、登録したパッケージから辿る構成行を重複を除いて1,000件まで許す", async () => {
    const { source } = sourceOf({
      Q: [{ components: [child("S", 1)] }],
      R: [{ components: [child("S", 1)] }],
      S: [{ components: axes("X", 998) }],
    });

    const result = await expandRegisteredPointPackages(
      source,
      [
        { pointPackageId: "Q", weight: 1 },
        { pointPackageId: "R", weight: 1 },
      ],
      now,
    );

    expect(result.ok).toBe(true);
  });

  it("登録したパッケージから辿る構成行が1,000件を超えると、LIMIT_EXCEEDED とする", async () => {
    const { source } = sourceOf({
      Q: [{ components: axes("X", 1_000) }],
      R: [{ components: [axis("Y", 1)] }],
    });

    const result = await expandRegisteredPointPackages(
      source,
      [
        { pointPackageId: "Q", weight: 1 },
        { pointPackageId: "R", weight: 1 },
      ],
      now,
    );

    expect(result).toEqual({ ok: false, reason: "LIMIT_EXCEEDED" });
  });
});
