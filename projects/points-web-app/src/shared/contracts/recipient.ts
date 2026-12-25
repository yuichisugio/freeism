import * as v from "valibot";

/**
 * Accountsが定義するProvider識別子。
 * 宛先の`provider`の許可値に使い、画面の選択肢にも同じ値を使う。
 * @see ../../../../accounts-web-app/src/shared/providers.ts
 * @see ../../../../accounts-web-app/docs/specification/v0.1/verify-url.ja.md#サービス別の識別
 */
export const PROVIDER_IDS = [
  "google",
  "github",
  "orcid",
  "gitlab",
  "stackoverflow",
  "qiita",
  "note",
  "zenn",
  "codeberg",
  "x",
  "huggingface",
] as const;

/**
 * Provider識別子の型。
 */
export type ProviderId = (typeof PROVIDER_IDS)[number];

/**
 * 1つの宛先に指定できるURL候補の件数の上限。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
export const RECIPIENT_PROFILE_URL_LIMIT = 5;

/**
 * 評価の宛先として入力した値。
 * URL候補・Accountsの利用者・Providerの固有ID・Providerのユーザー名のどれか1種類とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
export const recipientInputSchema = v.variant("type", [
  v.object({ type: v.literal("URL"), profileUrls: v.pipe(v.array(v.string()), v.readonly()) }),
  v.object({
    type: v.literal("ACCOUNTS_USER"),
    accountsOrigin: v.string(),
    accountsUserId: v.string(),
  }),
  v.object({
    type: v.literal("PROVIDER_ACCOUNT"),
    provider: v.picklist(PROVIDER_IDS),
    providerAccountId: v.string(),
  }),
  v.object({
    type: v.literal("PROVIDER_USERNAME"),
    provider: v.picklist(PROVIDER_IDS),
    providerUsername: v.string(),
  }),
]);

/**
 * 評価の宛先として入力した値の型。
 */
export type RecipientInput = v.InferOutput<typeof recipientInputSchema>;

/**
 * 宛先の照合の結果。
 * 人物を選べた場合は、選んだAccountsのoriginとユーザーIDを持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export const recipientResolutionSchema = v.object({
  result: v.picklist(["MATCHED", "NO_MATCH"]),
  accountsOrigin: v.nullable(v.string()),
  accountsUserId: v.nullable(v.string()),
});

/**
 * 評価の受領状態。
 * 本人が受領済みか、本人が決まっていない未受領かとする。
 */
export const RECEIPT_STATUSES = ["RECEIVED", "UNCLAIMED"] as const;
