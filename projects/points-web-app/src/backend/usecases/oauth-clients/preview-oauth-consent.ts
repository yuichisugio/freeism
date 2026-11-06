import {
  type OAuthConsentRequest,
  parseOAuthConsentRequest,
} from "../../domain/oauth-clients/oauth-consent-request";
import type { OAuthClientRepository } from "../ports/oauth-client-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 同意画面の表示前の確認が使う実装。
 * `verifyOAuthQuery`は、署名付きのクエリの署名と期限を、認可サーバーの秘密鍵で確かめる。
 */
export interface OAuthConsentPreviewDependencies {
  oauthClients: OAuthClientRepository;
  verifyOAuthQuery: (oauthQuery: string) => Promise<boolean>;
}

/**
 * 同意画面の表示前の確認の結果。
 * 認可を求めるアプリの公開情報と、Client IDを除いた要求の内容を持つ。
 * アプリの紹介URL・説明文は、未登録なら`null`とする。
 */
export interface OAuthConsentPreviewResult extends Omit<OAuthConsentRequest, "clientId"> {
  client: { clientId: string; name: string; uri: string | null; description: string | null };
}

/**
 * 同意画面に表示する、認可を求めるアプリの公開情報と要求の内容を返す。
 * 署名付きのクエリが改変・期限切れなら`OAUTH_QUERY_INVALID`、クライアントが存在しないか停止中なら`RESOURCE_NOT_FOUND`とする。
 * 本人のログインと利用可否は、経路の共通の前処理で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meoauth-consentpreview
 * @see ../../http/routes/oauth-consent-routes.worker.test.ts
 */
export async function previewOAuthConsent(
  { oauthClients, verifyOAuthQuery }: OAuthConsentPreviewDependencies,
  oauthQuery: string,
): Promise<OAuthConsentPreviewResult> {
  if (!(await verifyOAuthQuery(oauthQuery))) throw new UsecaseError("OAUTH_QUERY_INVALID");
  const { clientId, ...request } = parseOAuthConsentRequest(oauthQuery);
  const client = await oauthClients.find(clientId);
  if (client === null || client.status === "INACTIVE") throw new UsecaseError("RESOURCE_NOT_FOUND");
  return {
    client: {
      clientId,
      name: client.name,
      uri: client.uri,
      description: client.description,
    },
    ...request,
  };
}
