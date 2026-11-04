import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  findAutoDistributionVersions,
  putAutoDistributionSetting,
} from "../../test/support/auto-distribution";
import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import {
  signInAsAppAdmin,
  signInAsClosedUser,
  signInAsNewUser,
} from "../../test/support/oauth-login";
import {
  axisOf,
  createPointPackage,
  insertAxisVersion,
  insertPublicAxes,
  insertPublicPackage,
} from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * ログインした本人を管理者とする評価軸1つの構成のパッケージを作り、そのIDを返す。
 * 指定しない項目は、作成の初期値（停止中・非公開）にする。
 */
async function createPackage(
  browser: TestBrowser,
  settings: Record<string, unknown> = {},
): Promise<string> {
  const axis = await createEvaluationCriterion(browser);
  return createPointPackage(browser, [axisOf(axis)], settings);
}

/**
 * 有効にした自動分配の設定の本文を作る。
 */
function enabledSetting(targets: { pointPackageId: string; weight: number }[]) {
  return { enabled: true, distributionBasis: "PERCENT", distributionValue: "10", targets };
}

/**
 * 入力エラーの`errors`を読む。
 */
async function errorsOf(response: Response) {
  return (await response.json<{ errors: unknown[] }>()).errors;
}

/**
 * 公式パッケージ・自動分配の設定の保存を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 */
describe("自動分配の設定の保存", () => {
  it("最初の保存は、割合を最大公約数で正規化した登録と設定のバージョンを保存し、保存後の設定を返して監査ログへ記録する", async () => {
    const other = await signInAsNewUser();
    const first = await createPackage(other.browser, { isPublic: true });
    const second = await createPackage(other.browser, { isPublic: true, status: "ACTIVE" });
    const { browser, userId } = await signInAsNewUser();
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await putAutoDistributionSetting(browser, {
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "12.50",
      targets: [
        { pointPackageId: second, weight: 6 },
        { pointPackageId: first, weight: 4 },
      ],
    });

    expect(response.status).toBe(200);
    const versions = await findAutoDistributionVersions(userId);
    expect(versions).toEqual([
      {
        id: expect.stringMatching(/^adver_/),
        enabled: 1,
        distribution_basis: "PERCENT",
        distribution_value: "12.5",
        effective_at: expect.any(Number),
        targets: [
          { point_package_id: second, weight: 3, display_order: 0 },
          { point_package_id: first, weight: 2, display_order: 1 },
        ],
      },
    ]);
    expect(await response.json()).toEqual({
      data: {
        enabled: true,
        distributionBasis: "PERCENT",
        distributionValue: "12.5",
        targets: [
          { pointPackageId: second, weight: 3 },
          { pointPackageId: first, weight: 2 },
        ],
        effectiveAt: new Date(versions[0]!.effective_at).toISOString(),
      },
      meta: { requestId: expect.stringMatching(/^req_/) },
    });
    expect(auditOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "AUDIT",
        operation: "replaceAutoDistributionSetting",
        outcome: "SUCCESS",
      }),
    );
  });

  it("並べ替えだけなら最新のバージョンの表示順を書き換え、同じ内容の再送では書き込まない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const first = await createPackage(browser);
    const second = await createPackage(browser);
    await putAutoDistributionSetting(
      browser,
      enabledSetting([
        { pointPackageId: first, weight: 1 },
        { pointPackageId: second, weight: 2 },
      ]),
    );
    const [saved] = await findAutoDistributionVersions(userId);

    const reordered = enabledSetting([
      { pointPackageId: second, weight: 4 },
      { pointPackageId: first, weight: 2 },
    ]);
    const reorderResponse = await putAutoDistributionSetting(browser, reordered);
    const resendResponse = await putAutoDistributionSetting(browser, reordered);

    expect(reorderResponse.status).toBe(200);
    expect(resendResponse.status).toBe(200);
    expect(await findAutoDistributionVersions(userId)).toEqual([
      {
        ...saved,
        targets: [
          { point_package_id: second, weight: 2, display_order: 0 },
          { point_package_id: first, weight: 1, display_order: 1 },
        ],
      },
    ]);
    expect((await resendResponse.json<{ data: unknown }>()).data).toMatchObject({
      targets: [
        { pointPackageId: second, weight: 2 },
        { pointPackageId: first, weight: 1 },
      ],
      effectiveAt: new Date(saved!.effective_at).toISOString(),
    });
  });

  it.each([
    ["配分割合", { targets: [{ weight: 2 }, { weight: 1 }] }],
    ["分配する割合", { distributionValue: "10.5" }],
    ["分配する額の決め方", { distributionBasis: "FIXED_AMOUNT" }],
    ["有効・無効", { enabled: false }],
  ])("%sが変わる保存は、新しいバージョンを足し、前のバージョンを残す", async (_, change) => {
    const { browser, userId } = await signInAsNewUser();
    const first = await createPackage(browser);
    const second = await createPackage(browser);
    const targetIds = [first, second];
    await putAutoDistributionSetting(
      browser,
      enabledSetting(targetIds.map((pointPackageId) => ({ pointPackageId, weight: 1 }))),
    );
    const { targets, ...rest } = change as { targets?: { weight: number }[] };

    const response = await putAutoDistributionSetting(browser, {
      ...enabledSetting(
        targetIds.map((pointPackageId, index) => ({
          pointPackageId,
          weight: targets?.[index]?.weight ?? 1,
        })),
      ),
      ...rest,
    });

    expect(response.status).toBe(200);
    const versions = await findAutoDistributionVersions(userId);
    expect(versions).toHaveLength(2);
    expect(versions[1]!.effective_at).toBeGreaterThan(versions[0]!.effective_at);
    expect(versions[0]!.targets).toHaveLength(2);
  });

  it("全登録を解除して無効にすると、登録0件・無効のバージョンを足す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const pointPackageId = await createPackage(browser);
    await putAutoDistributionSetting(browser, enabledSetting([{ pointPackageId, weight: 1 }]));

    const response = await putAutoDistributionSetting(browser, { enabled: false, targets: [] });

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      enabled: false,
      distributionBasis: null,
      distributionValue: null,
      targets: [],
      effectiveAt: expect.any(String),
    });
    const versions = await findAutoDistributionVersions(userId);
    expect(versions[1]).toMatchObject({
      enabled: 0,
      distribution_basis: null,
      distribution_value: null,
      targets: [],
    });
  });

  it("割合は100ちょうどまで受け付ける", async () => {
    const { browser } = await signInAsNewUser();
    const pointPackageId = await createPackage(browser);

    const response = await putAutoDistributionSetting(browser, {
      ...enabledSetting([{ pointPackageId, weight: 1 }]),
      distributionValue: "100",
    });

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toMatchObject({
      distributionBasis: "PERCENT",
      distributionValue: "100",
    });
  });

  it("固定額は0以上の金額とし、停止中のパッケージも登録できる", async () => {
    const { browser } = await signInAsNewUser();
    const pointPackageId = await createPackage(browser, { status: "INACTIVE" });

    const response = await putAutoDistributionSetting(browser, {
      enabled: true,
      distributionBasis: "FIXED_AMOUNT",
      distributionValue: "0",
      targets: [{ pointPackageId, weight: 1 }],
    });

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toMatchObject({
      distributionBasis: "FIXED_AMOUNT",
      distributionValue: "0",
    });
  });
});

describe("登録するパッケージの検証", () => {
  it("編集権限がある本人とappAdminは、非公開のパッケージを新しく登録できる", async () => {
    const owner = await signInAsNewUser();
    const privatePackage = await createPackage(owner.browser);
    const admin = await signInAsAppAdmin();

    for (const { browser } of [owner, admin]) {
      const response = await putAutoDistributionSetting(
        browser,
        enabledSetting([{ pointPackageId: privatePackage, weight: 1 }]),
      );

      expect(response.status).toBe(200);
    }
  });

  it("編集権限がない非公開のパッケージと存在しないパッケージは、区別せずに 422 VALIDATION_FAILED で拒否し、何も保存しない", async () => {
    const other = await signInAsNewUser();
    const privatePackage = await createPackage(other.browser);
    const publicPackage = await createPackage(other.browser, { isPublic: true });
    const { browser, userId } = await signInAsNewUser();

    const response = await putAutoDistributionSetting(
      browser,
      enabledSetting([
        { pointPackageId: publicPackage, weight: 1 },
        { pointPackageId: privatePackage, weight: 1 },
        { pointPackageId: "missing-package", weight: 1 },
      ]),
    );

    expect(response.status).toBe(422);
    expect(await errorsOf(response)).toEqual([
      expect.objectContaining({
        field: "targets.1.pointPackageId",
        code: "AUTO_DISTRIBUTION_TARGET_UNAVAILABLE",
      }),
      expect.objectContaining({
        field: "targets.2.pointPackageId",
        code: "AUTO_DISTRIBUTION_TARGET_UNAVAILABLE",
      }),
    ]);
    expect(await findAutoDistributionVersions(userId)).toEqual([]);
  });

  it("公開時から登録したパッケージは、非公開へ変わった後も登録を保てる", async () => {
    const other = await signInAsNewUser();
    const kept = await createPackage(other.browser, { isPublic: true });
    const { browser } = await signInAsNewUser();
    await putAutoDistributionSetting(
      browser,
      enabledSetting([{ pointPackageId: kept, weight: 1 }]),
    );
    await sendJson(other.browser, "PATCH", `/api/v1/point-packages/${kept}`, {
      expectedVersion: 1,
      isPublic: false,
    });

    const response = await putAutoDistributionSetting(browser, {
      ...enabledSetting([{ pointPackageId: kept, weight: 1 }]),
      distributionValue: "20",
    });

    expect(response.status).toBe(200);
  });

  it("全登録パッケージの展開で辿る構成行は1,000件まで許し、超えると 422 VALIDATION_FAILED とする", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axes = await insertPublicAxes(userId, 1_000);
    const large = await insertPublicPackage(userId, axes);
    const small = await insertPublicPackage(userId, axes.slice(0, 1));

    const atLimit = await putAutoDistributionSetting(
      browser,
      enabledSetting([{ pointPackageId: large, weight: 1 }]),
    );
    const overLimit = await putAutoDistributionSetting(
      browser,
      enabledSetting([
        { pointPackageId: large, weight: 1 },
        { pointPackageId: small, weight: 1 },
      ]),
    );

    expect(atLimit.status).toBe(200);
    expect(overLimit.status).toBe(422);
    expect(await errorsOf(overLimit)).toEqual([
      expect.objectContaining({ field: "targets", code: "POINT_PACKAGE_LIMIT_EXCEEDED" }),
    ]);
  });

  it("登録先の更新で展開が1,000件を超えた後も、並べ替えと無効化の保存はでき、有効のまま計算条件を変える保存は拒否する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axes = await insertPublicAxes(userId, 1_000);
    const large = await insertPublicPackage(userId, axes.slice(0, 999));
    const small = await insertPublicPackage(userId, axes.slice(0, 1));
    const targets = [
      { pointPackageId: large, weight: 1 },
      { pointPackageId: small, weight: 1 },
    ];
    await putAutoDistributionSetting(browser, enabledSetting(targets));
    await insertAxisVersion(small, axes.slice(0, 2), 1);

    const reordered = await putAutoDistributionSetting(
      browser,
      enabledSetting(targets.toReversed()),
    );
    const changed = await putAutoDistributionSetting(browser, {
      ...enabledSetting(targets),
      distributionValue: "20",
    });
    const disabled = await putAutoDistributionSetting(browser, {
      ...enabledSetting(targets),
      enabled: false,
    });

    expect(reordered.status).toBe(200);
    expect(changed.status).toBe(422);
    expect(disabled.status).toBe(200);
  });
});

describe("入力の検証", () => {
  it.each([
    ["登録0件での有効化", { targets: [] }],
    ["有効化での分配する額の決め方の省略", { distributionBasis: undefined }],
    ["有効化での分配する割合の省略", { distributionValue: undefined }],
    ["100を超える割合", { distributionValue: "100.0001" }],
    ["負の割合", { distributionValue: "-1" }],
    ["負の固定額", { distributionBasis: "FIXED_AMOUNT", distributionValue: "-0.0001" }],
    ["小数5桁の割合", { distributionValue: "1.00001" }],
    ["数値の割合", { distributionValue: 10 }],
    ["0の配分割合", { targets: [{ pointPackageId: "p", weight: 0 }] }],
    ["整数でない配分割合", { targets: [{ pointPackageId: "p", weight: 1.5 }] }],
    [
      "安全整数を超える配分割合",
      { targets: [{ pointPackageId: "p", weight: Number.MAX_SAFE_INTEGER + 1 }] },
    ],
    [
      "重複したパッケージ",
      {
        targets: [
          { pointPackageId: "p", weight: 1 },
          { pointPackageId: "p", weight: 2 },
        ],
      },
    ],
    [
      "101件の登録",
      {
        targets: Array.from({ length: 101 }, (_, index) => ({
          pointPackageId: `p-${index}`,
          weight: 1,
        })),
      },
    ],
    ["登録の省略", { targets: undefined }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, change) => {
    const { browser } = await signInAsNewUser();

    const response = await putAutoDistributionSetting(browser, {
      ...enabledSetting([{ pointPackageId: "p", weight: 1 }]),
      ...change,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("未ログインの保存は 401 AUTHENTICATION_REQUIRED、退会済みの本人の保存は 403 ACCOUNT_CLOSED で拒否する", async () => {
    const body = { enabled: false, targets: [] };
    const closed = await signInAsClosedUser();

    const anonymous = await putAutoDistributionSetting(createTestBrowser(), body);
    const closedResponse = await putAutoDistributionSetting(closed.browser, body);

    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
    expect(closedResponse.status).toBe(403);
    expect(await closedResponse.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    expect(await findAutoDistributionVersions(closed.userId)).toEqual([]);
  });
});
