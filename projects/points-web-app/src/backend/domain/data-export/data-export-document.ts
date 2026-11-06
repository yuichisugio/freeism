import type {
  AutoDistributionSettings,
  DistributionBasis,
} from "../auto-distribution/auto-distribution-setting";
import type {
  AutoDistributionMode,
  EvaluationCriterion,
  EvaluationCriterionStatus,
} from "../evaluation-criteria/evaluation-criterion";
import type { ExchangeRate, ExchangeRateStatus } from "../exchange-rates/exchange-rate";
import { formatAmount } from "../money/amount";
import { type OAuthClient, toStandardClientFields } from "../oauth-clients/oauth-client";
import type { PointPackage, PointPackageStatus } from "../point-packages/point-package";
import type { PointAccountSummary } from "../points/point-account";
import type { ProfileSettings } from "../users/points-user";

/**
 * エクスポート形式のバージョン。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export const DATA_EXPORT_FORMAT_VERSION = 1;

/**
 * 整形後のJSONのUTF-8の最大バイト数（5MiB）。
 * 設定復元の受付上限と同じにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export const DATA_EXPORT_BYTE_LIMIT = 5_242_880;

/**
 * 設定復元の1回の確定で扱う件数の上限。
 * `targets`は評価軸とパッケージの合計、`components`はパッケージの直接の構成要素の合計、`pointItems`は金額の公開設定の件数とする。
 * D1の1回のbatchで確定できる量として暫定で決め、計測して見直す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
export const SETTINGS_RESTORE_LIMITS = {
  targets: 200,
  exchangeRates: 500,
  components: 20_000,
  pointItems: 1_000,
} as const;

/**
 * プロフィールの設定の区画。
 * 本人のプロフィール設定APIの要求と同じ入れ子の形とする。
 * 口座がなければ、金額の公開設定の項目を省く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
export interface ProfileSettingsSection {
  isPublic: boolean;
  basicInfo: { isPublic: boolean; name: string; description: string };
  points: {
    isPublic: boolean;
    items?: {
      evaluationCriterionId: string;
      isBalancePublic: boolean;
      isEvaluationTotalPublic: boolean;
    }[];
  };
  pointPackages: { isPublic: boolean };
  connections: { isPublic: boolean };
  history: { isPublic: boolean };
}

/**
 * 公式パッケージの登録と自動分配の設定の区画。
 * 設定の保存APIの要求と同じ形とし、決め方と値は組で持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
export interface PointPackageRegistrationSection {
  enabled: boolean;
  distributionBasis?: DistributionBasis;
  distributionValue?: string;
  targets: { pointPackageId: string; weight: number }[];
}

/**
 * 評価軸の設定の1件。
 * 作成APIの要求の項目に、対象のIDと`version`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteria
 */
export interface EvaluationCriterionSection {
  id: string;
  version: number;
  name: string;
  description: string;
  relatedUrl: string[];
  status: EvaluationCriterionStatus;
  isPublic: boolean;
  transferEnabled: boolean;
  exchangeEnabled: boolean;
  buyNowEnabled: boolean;
  autoDistributionMode: AutoDistributionMode;
  minimumUnit: string;
}

/**
 * パッケージの設定の1件。
 * 作成APIの要求の項目に、対象のIDと`version`を加え、構成は表示順に並べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 */
export interface PointPackageSection {
  id: string;
  version: number;
  name: string;
  description: string | null;
  relatedUrl: string[];
  status: PointPackageStatus;
  isPublic: boolean;
  components: (
    | { type: "AXIS"; evaluationCriterionId: string; weight: number }
    | { type: "PACKAGE"; pointPackageId: string; weight: number }
  )[];
}

/**
 * 交換倍率の設定の1件。
 * 方向を対象のキーとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
export interface ExchangeRateSection {
  sourceEvaluationCriterionId: string;
  targetEvaluationCriterionId: string;
  multiplier: string;
  status: ExchangeRateStatus;
  version: number;
}

// --------------------------------------------------

/**
 * 本人のプロフィールの設定と口座ごとの金額の公開設定を、プロフィールの設定の区画にする。
 * @see ./data-export-document.test.ts
 */
export function describeProfileSettings(
  user: ProfileSettings,
  accounts: readonly Pick<
    PointAccountSummary,
    "evaluationCriterionId" | "isBalancePublic" | "isEvaluationTotalPublic"
  >[],
): ProfileSettingsSection {
  return {
    isPublic: user.isProfilePublic,
    basicInfo: {
      isPublic: user.isBasicInfoPublic,
      name: user.name,
      description: user.description,
    },
    points: {
      isPublic: user.isPointListPublic,
      ...(accounts.length === 0
        ? {}
        : {
            items: accounts.map((account) => ({
              evaluationCriterionId: account.evaluationCriterionId,
              isBalancePublic: account.isBalancePublic,
              isEvaluationTotalPublic: account.isEvaluationTotalPublic,
            })),
          }),
    },
    pointPackages: { isPublic: user.isPointPackagesPublic },
    connections: { isPublic: user.isConnectionsPublic },
    history: { isPublic: user.isHistoryPublic },
  };
}

/**
 * 本人の最新の自動分配の設定を、公式パッケージの登録の区画にする。
 * 設定がなければ、無効・登録0件とする。
 * @see ./data-export-document.test.ts
 */
export function describePointPackageRegistration(
  setting: AutoDistributionSettings | null,
): PointPackageRegistrationSection {
  if (setting === null) return { enabled: false, targets: [] };
  const { enabled, distributionBasis, distributionValue, targets } = setting;
  return {
    enabled,
    ...(distributionBasis === null || distributionValue === null
      ? {}
      : { distributionBasis, distributionValue: formatAmount(distributionValue) }),
    targets: targets.map(({ pointPackageId, weight }) => ({ pointPackageId, weight })),
  };
}

/**
 * 評価軸を、評価軸の設定の1件にする。
 */
export function describeEvaluationCriterionSettings(
  criterion: EvaluationCriterion,
): EvaluationCriterionSection {
  return {
    id: criterion.id,
    version: criterion.version,
    name: criterion.name,
    description: criterion.description,
    relatedUrl: criterion.relatedUrl,
    status: criterion.status,
    isPublic: criterion.isPublic,
    transferEnabled: criterion.transferEnabled,
    exchangeEnabled: criterion.exchangeEnabled,
    buyNowEnabled: criterion.buyNowEnabled,
    autoDistributionMode: criterion.autoDistributionMode,
    minimumUnit: formatAmount(criterion.minimumUnit),
  };
}

/**
 * パッケージを、パッケージの設定の1件にする。
 * 構成要素のIDは、種類ごとの項目名で返す。
 * @see ./data-export-document.test.ts
 */
export function describePointPackageSettings(pointPackage: PointPackage): PointPackageSection {
  return {
    id: pointPackage.id,
    version: pointPackage.version,
    name: pointPackage.name,
    description: pointPackage.description,
    relatedUrl: pointPackage.relatedUrl,
    status: pointPackage.status,
    isPublic: pointPackage.isPublic,
    components: pointPackage.components.map(({ type, id, weight }) =>
      type === "AXIS"
        ? { type, evaluationCriterionId: id, weight }
        : { type, pointPackageId: id, weight },
    ),
  };
}

/**
 * 交換倍率を、交換倍率の設定の1件にする。
 */
export function describeExchangeRateSettings(rate: ExchangeRate): ExchangeRateSection {
  return {
    sourceEvaluationCriterionId: rate.sourceEvaluationCriterionId,
    targetEvaluationCriterionId: rate.targetEvaluationCriterionId,
    multiplier: formatAmount(rate.multiplier),
    status: rate.status,
    version: rate.version,
  };
}

/**
 * OAuthクライアントを、Better Authの標準のクライアント情報の項目名の1件にする。
 * 標準の登録へ渡す項目に、Client IDと利用状態（標準の`disabled`）を加え、秘密の値は持たない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export function describeOAuthClientSettings(client: OAuthClient) {
  return {
    client_id: client.clientId,
    ...toStandardClientFields(client),
    disabled: client.status === "INACTIVE",
  };
}

// --------------------------------------------------

/**
 * エクスポートの文書を、2字下げで整形したJSONのUTF-8のバイト列にする。
 * 上限には、括弧・区切り・エスケープ後の文字列を含む全バイト数を数え、超える場合は`null`を返す。
 * 応答はこのバイト列をそのまま返し、整形し直さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ./data-export-document.test.ts
 */
export function serializeDataExport(document: unknown): Uint8Array<ArrayBuffer> | null {
  const bytes = new TextEncoder().encode(JSON.stringify(document, null, 2));
  return bytes.length > DATA_EXPORT_BYTE_LIMIT ? null : bytes;
}
