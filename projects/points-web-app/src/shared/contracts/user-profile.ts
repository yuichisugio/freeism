import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * プロフィールの区画。
 * 閲覧者に見せる区画は保存した公開設定`isPublic`と内容を持ち、見せない区画は`isPublic`だけを持つ。
 * 見せない区画は余分な項目を拒み、内容の項目を誤った区画が見せない区画として通らないようにする。
 */
function profileSectionSchema<TEntries extends v.ObjectEntries>(entries: TEntries) {
  return v.union([
    v.object({ isPublic: v.boolean(), ...entries }),
    v.strictObject({ isPublic: v.boolean() }),
  ]);
}

/**
 * ポイント一覧の評価軸の1件。
 * 金額は、公開した金額と本人の取得でだけ返す。
 */
export const profilePointItemSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.string(),
  status: v.picklist(["ACTIVE", "INACTIVE"]),
  isBalancePublic: v.boolean(),
  isEvaluationTotalPublic: v.boolean(),
  balance: v.optional(decimalSchema),
  evaluationTotal: v.optional(decimalSchema),
  minimumUnit: decimalSchema,
  spendableBalance: v.optional(decimalSchema),
});

/**
 * 公式パッケージの1件。
 * 閲覧者が閲覧できない非公開パッケージは、匿名名で返す。
 */
const profilePointPackageItemSchema = v.object({
  pointPackageId: v.nullable(v.string()),
  anonymized: v.boolean(),
  name: v.string(),
  weight: v.pipe(v.number(), v.integer()),
});

/**
 * Accountsの外部アカウントの識別子。
 * 形式は、Accountsの照合入力と共通とする。
 */
const externalAccountIdentifierSchema = v.variant("type", [
  v.object({ type: v.literal("url"), url: v.string() }),
  v.object({ type: v.literal("provider_account"), provider: v.string(), accountId: v.string() }),
  v.object({ type: v.literal("provider_username"), provider: v.string(), username: v.string() }),
]);

/**
 * 連携情報の外部アカウントの1件。
 * 証明方法は、方法と成功日時だけを返す。
 */
const externalAccountSchema = v.object({
  service: v.nullable(v.string()),
  displayName: v.nullable(v.string()),
  identifiers: v.array(externalAccountIdentifierSchema),
  verificationStatus: v.picklist(["verified", "unverified"]),
  verifications: v.array(
    v.object({
      method: v.picklist(["oauth", "bidirectional_link", "dns_txt"]),
      verifiedAt: v.nullable(v.string()),
    }),
  ),
  linkedAt: v.nullable(v.string()),
});

/**
 * 連携情報の1件。
 * 連携行のID・情報提供状態・取得日時は、本人にだけ返す。
 */
export const profileConnectionItemSchema = v.object({
  id: v.optional(v.string()),
  accountsOrigin: v.string(),
  accountsServiceName: v.string(),
  accountsUserId: v.string(),
  accountsProfileUrl: v.string(),
  provisionStatus: v.optional(v.nullable(v.picklist(["PROVIDED", "NOT_PROVIDED"]))),
  externalAccounts: v.nullable(v.array(externalAccountSchema)),
  externalAccountsFetchedAt: v.optional(v.nullable(v.string())),
});

/**
 * 利用者の詳細。
 * 本人には公開設定によらず全区画の内容を、他人には公開した区画の内容だけを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuserid
 */
const userProfileSchema = v.object({
  id: v.string(),
  isPublic: v.boolean(),
  basicInfo: profileSectionSchema({ name: v.string(), description: v.string() }),
  points: profileSectionSchema({ items: v.array(profilePointItemSchema) }),
  pointPackages: profileSectionSchema({
    autoDistributionEnabled: v.nullable(v.boolean()),
    distributionBasis: v.nullable(v.picklist(["PERCENT", "FIXED_AMOUNT"])),
    distributionValue: v.nullable(decimalSchema),
    effectiveAt: v.nullable(v.string()),
    items: v.array(profilePointPackageItemSchema),
  }),
  connections: profileSectionSchema({ items: v.array(profileConnectionItemSchema) }),
  history: v.object({ isPublic: v.boolean() }),
});

/**
 * 利用者の詳細の型。
 * 画面は、成功の本文を`SuccessBody<UserProfile>`として受け取る。
 */
export type UserProfile = v.InferOutput<typeof userProfileSchema>;

/**
 * 連携情報の1件の型。
 */
export type ProfileConnectionItem = v.InferOutput<typeof profileConnectionItemSchema>;

/**
 * 連携情報の外部アカウントの1件の型。
 */
export type ProfileExternalAccount = v.InferOutput<typeof externalAccountSchema>;

/**
 * 利用者の詳細の取得と、本人のプロフィールの設定の成功の本文。
 */
export const userProfileBodySchema = v.pipe(
  successBodySchema(userProfileSchema),
  v.metadata({ ref: "UserProfileBody" }),
);
