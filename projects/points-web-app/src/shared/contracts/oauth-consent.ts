import * as v from "valibot";

import { OAUTH_SCOPES } from "../utils/oauth-scopes";
import { successBodySchema } from "./success-body";

/**
 * 同意画面の表示前の確認の結果。
 * 認可を求めるアプリの公開情報、戻り先のorigin、要求されたscope、表示名を提供するかを持つ。
 * アプリの紹介URL・説明文は、未登録なら`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meoauth-consentpreview
 */
const oauthConsentPreviewSchema = v.object({
  client: v.object({
    clientId: v.string(),
    name: v.string(),
    uri: v.nullable(v.string()),
    description: v.nullable(v.string()),
  }),
  redirectOrigin: v.string(),
  scopes: v.array(v.picklist(OAUTH_SCOPES)),
  providesDisplayName: v.boolean(),
});

/**
 * 同意画面の表示前の確認の結果の型。
 */
export type OAuthConsentPreview = v.InferOutput<typeof oauthConsentPreviewSchema>;

/**
 * 同意画面の表示前の確認の成功の本文。
 */
export const oauthConsentPreviewBodySchema = successBodySchema(oauthConsentPreviewSchema);
