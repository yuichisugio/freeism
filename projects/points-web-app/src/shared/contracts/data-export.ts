import * as v from "valibot";

import { adminMembershipSchema } from "./account-closure";
import { decimalSchema } from "./decimal";
import { monthlyEvaluationSettingSchema } from "./evaluation-criterion";
import { myNotificationDetailSchema } from "./notifications";
import { pointHistoryItemSchema } from "./point-history";
import { TARGET_STATUSES } from "./point-package";
import { profileConnectionItemSchema, profilePointItemSchema } from "./user-profile";

/**
 * JSONエクスポートの形式のバージョン。
 * 設定の復元は、このバージョンのファイルだけを受け付ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export const DATA_EXPORT_FORMAT_VERSION = 1;

/**
 * JSONエクスポートの整形後のUTF-8の最大バイト数（5MiB）。
 * 設定の復元で選べるファイルと、受け付ける本文の上限と同じにする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export const DATA_EXPORT_BYTE_LIMIT = 5_242_880;

// --------------------------------------------------

/**
 * 公開設定だけを持つプロフィールの区画。
 */
const visibilitySectionSchema = v.object({ isPublic: v.boolean() });

/**
 * 復元できる設定の区画。
 * 各区画は、対応する設定・作成APIの要求と同じ形とし、評価軸・パッケージには対象のIDと`version`を加える。
 * OAuthクライアントは、Better Authの標準のクライアント情報の項目名とし、復元しない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
const exportedSettingsSchema = v.object({
  profile: v.object({
    isPublic: v.boolean(),
    basicInfo: v.object({ isPublic: v.boolean(), name: v.string(), description: v.string() }),
    points: v.object({
      isPublic: v.boolean(),
      items: v.optional(
        v.array(
          v.object({
            evaluationCriterionId: v.string(),
            isBalancePublic: v.boolean(),
            isEvaluationTotalPublic: v.boolean(),
          }),
        ),
      ),
    }),
    pointPackages: visibilitySectionSchema,
    connections: visibilitySectionSchema,
    history: visibilitySectionSchema,
  }),
  pointPackageRegistration: v.object({
    enabled: v.boolean(),
    distributionBasis: v.optional(v.picklist(["PERCENT", "FIXED_AMOUNT"])),
    distributionValue: v.optional(decimalSchema),
    targets: v.array(
      v.object({ pointPackageId: v.string(), weight: v.pipe(v.number(), v.integer()) }),
    ),
  }),
  evaluationCriteria: v.array(
    v.object({
      id: v.string(),
      version: v.pipe(v.number(), v.integer()),
      name: v.string(),
      description: v.string(),
      relatedUrl: v.array(v.string()),
      status: v.picklist(TARGET_STATUSES),
      isPublic: v.boolean(),
      transferEnabled: v.boolean(),
      exchangeEnabled: v.boolean(),
      buyNowEnabled: v.boolean(),
      autoDistributionMode: v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"]),
      minimumUnit: decimalSchema,
    }),
  ),
  pointPackages: v.array(
    v.object({
      id: v.string(),
      version: v.pipe(v.number(), v.integer()),
      name: v.string(),
      description: v.nullable(v.string()),
      relatedUrl: v.array(v.string()),
      status: v.picklist(TARGET_STATUSES),
      isPublic: v.boolean(),
      components: v.array(
        v.variant("type", [
          v.object({
            type: v.literal("AXIS"),
            evaluationCriterionId: v.string(),
            weight: v.pipe(v.number(), v.integer()),
          }),
          v.object({
            type: v.literal("PACKAGE"),
            pointPackageId: v.string(),
            weight: v.pipe(v.number(), v.integer()),
          }),
        ]),
      ),
    }),
  ),
  exchangeRates: v.array(
    v.object({
      sourceEvaluationCriterionId: v.string(),
      targetEvaluationCriterionId: v.string(),
      multiplier: decimalSchema,
      status: v.picklist(["ACTIVE", "DISABLED"]),
      version: v.pipe(v.number(), v.integer()),
    }),
  ),
  oauthClients: v.array(
    v.object({
      client_id: v.string(),
      client_name: v.string(),
      client_uri: v.optional(v.string()),
      redirect_uris: v.array(v.string()),
      application_type: v.picklist(["web", "native"]),
      token_endpoint_auth_method: v.literal("private_key_jwt"),
      jwks: v.object({ keys: v.array(v.record(v.string(), v.unknown())) }),
      dpop_bound_access_tokens: v.boolean(),
      metadata: v.object({ description: v.nullable(v.string()) }),
      disabled: v.boolean(),
    }),
  ),
});

/**
 * 参照用データの区画。
 * 本人用の取得APIが本人に返す項目とし、復元しない。
 * 外部アプリへのOAuth認可は、Better Authの標準の`getOAuthConsents`の項目とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
const exportedReferenceSchema = v.object({
  user: v.object({
    userId: v.string(),
    pointsStatus: v.picklist(["ACTIVE", "CLOSED"]),
    createdAt: v.string(),
  }),
  pointAccounts: v.array(profilePointItemSchema),
  ledgerEntries: v.array(pointHistoryItemSchema),
  monthlyEvaluationSettings: v.array(
    v.object({ evaluationCriterionId: v.string(), ...monthlyEvaluationSettingSchema.entries }),
  ),
  notifications: v.array(myNotificationDetailSchema),
  adminMemberships: v.array(adminMembershipSchema),
  loginAccounts: v.array(
    v.object({
      id: v.string(),
      providerId: v.string(),
      accountId: v.string(),
      scopes: v.array(v.string()),
      createdAt: v.string(),
      updatedAt: v.string(),
    }),
  ),
  accountsLinks: v.array(profileConnectionItemSchema),
  oauthAuthorizations: v.array(
    v.object({
      id: v.string(),
      clientId: v.string(),
      userId: v.nullable(v.string()),
      referenceId: v.nullable(v.string()),
      resources: v.nullable(v.array(v.string())),
      requestedUserInfoClaims: v.nullable(v.array(v.string())),
      scopes: v.array(v.string()),
      createdAt: v.string(),
      updatedAt: v.string(),
    }),
  ),
});

/**
 * JSONエクスポートの文書。
 * 成功の本文`{ data, meta }`で包まず、この文書を2字下げで整形したJSONをそのまま返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export const dataExportDocumentSchema = v.pipe(
  v.object({
    formatVersion: v.literal(DATA_EXPORT_FORMAT_VERSION),
    exportedAt: v.string(),
    settings: exportedSettingsSchema,
    reference: exportedReferenceSchema,
  }),
  v.metadata({ ref: "DataExportDocument" }),
);

/**
 * JSONエクスポートの文書の型。
 */
export type DataExportDocument = v.InferOutput<typeof dataExportDocumentSchema>;
