import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { DATA_EXPORT_BYTE_LIMIT } from "../../../shared/contracts/data-export";
import type { PointAccountSummary } from "../points/point-account";
import { INITIAL_PROFILE } from "../users/points-user";
import {
  describePointPackageRegistration,
  describePointPackageSettings,
  describeProfileSettings,
  serializeDataExport,
} from "./data-export-document";

/**
 * 本人の口座の要約を作る。
 * 指定しない項目は、公開の評価軸で金額を公開していない口座にする。
 */
function accountOf(
  evaluationCriterionId: string,
  fields: Partial<PointAccountSummary> = {},
): PointAccountSummary {
  return {
    evaluationCriterionId,
    name: "軸",
    status: "ACTIVE",
    isCriterionPublic: true,
    minimumUnit: new BigNumber(1),
    balance: new BigNumber(0),
    evaluationTotal: new BigNumber(0),
    isBalancePublic: false,
    isEvaluationTotalPublic: false,
    ...fields,
  };
}

/**
 * 整形後のJSONが指定したバイト数になる文書を作る。
 * 1つの文字列の長さで調整する。
 */
function documentOfBytes(byteLength: number) {
  const empty = new TextEncoder().encode(JSON.stringify({ padding: "" }, null, 2)).length;
  return { padding: "a".repeat(byteLength - empty) };
}

// --------------------------------------------------

/**
 * 整形とUTF-8のバイト数の上限を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
describe("serializeDataExport", () => {
  it("2字下げで整形したJSONを、BOMのないUTF-8のバイト列にする", () => {
    const bytes = serializeDataExport({ name: "名前", items: [1] });

    expect(bytes).not.toBeNull();
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes!)).toBe(
      '{\n  "name": "名前",\n  "items": [\n    1\n  ]\n}',
    );
  });

  it("5MiBちょうどは受け付け、1バイト超えると null を返す", () => {
    expect(serializeDataExport(documentOfBytes(DATA_EXPORT_BYTE_LIMIT))?.length).toBe(
      DATA_EXPORT_BYTE_LIMIT,
    );
    expect(serializeDataExport(documentOfBytes(DATA_EXPORT_BYTE_LIMIT + 1))).toBeNull();
  });

  it("上限は、エスケープ後の文字列と多バイト文字を含む全バイト数で数える", () => {
    const multiByte = "あ".repeat(Math.floor(DATA_EXPORT_BYTE_LIMIT / 3));

    expect(serializeDataExport({ multiByte })).toBeNull();
  });
});

/**
 * 復元できる設定の区画が、保存するAPIの要求項目の形になることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
describe("復元できる設定の区画", () => {
  it("プロフィールは、更新APIの入れ子の形で全区画の公開設定と口座ごとの金額の公開設定を持つ", () => {
    const profile = describeProfileSettings(
      { ...INITIAL_PROFILE, name: "本人", description: "説明", isHistoryPublic: true },
      [accountOf("ec_a", { isBalancePublic: true }), accountOf("ec_b")],
    );

    expect(profile).toEqual({
      isPublic: false,
      basicInfo: { isPublic: false, name: "本人", description: "説明" },
      points: {
        isPublic: false,
        items: [
          { evaluationCriterionId: "ec_a", isBalancePublic: true, isEvaluationTotalPublic: false },
          { evaluationCriterionId: "ec_b", isBalancePublic: false, isEvaluationTotalPublic: false },
        ],
      },
      pointPackages: { isPublic: false },
      connections: { isPublic: false },
      history: { isPublic: true },
    });
  });

  it("口座がなければ、プロフィールの金額の公開設定の項目を省く", () => {
    expect(describeProfileSettings(INITIAL_PROFILE, []).points).toEqual({ isPublic: false });
  });

  it("公式パッケージの登録は保存APIの形とし、未設定なら無効・登録0件にする", () => {
    expect(describePointPackageRegistration(null)).toEqual({ enabled: false, targets: [] });
    expect(
      describePointPackageRegistration({
        enabled: true,
        distributionBasis: "PERCENT",
        distributionValue: new BigNumber("12.5"),
        targets: [{ pointPackageId: "pkg_a", weight: 2 }],
      }),
    ).toEqual({
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "12.5",
      targets: [{ pointPackageId: "pkg_a", weight: 2 }],
    });
    expect(
      describePointPackageRegistration({
        enabled: false,
        distributionBasis: null,
        distributionValue: null,
        targets: [],
      }),
    ).toEqual({ enabled: false, targets: [] });
  });

  it("パッケージの構成は、種類ごとのIDの項目名で表示順に並べる", () => {
    const pointPackage = describePointPackageSettings({
      id: "pkg_a",
      organizationId: "org",
      version: 3,
      name: "パッケージ",
      description: null,
      relatedUrl: ["https://example.com"],
      status: "ACTIVE",
      isPublic: false,
      components: [
        { type: "PACKAGE", id: "pkg_child", weight: 1 },
        { type: "AXIS", id: "ec_a", weight: 2 },
      ],
      updatedByUserId: "user",
      createdAt: 0,
      updatedAt: 0,
      latestVersion: { id: "pkgver", effectiveAt: 0 },
    });

    expect(pointPackage).toEqual({
      id: "pkg_a",
      version: 3,
      name: "パッケージ",
      description: null,
      relatedUrl: ["https://example.com"],
      status: "ACTIVE",
      isPublic: false,
      components: [
        { type: "PACKAGE", pointPackageId: "pkg_child", weight: 1 },
        { type: "AXIS", evaluationCriterionId: "ec_a", weight: 2 },
      ],
    });
  });
});
