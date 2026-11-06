import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type OAuthConsentPreview,
  oauthConsentPreviewBodySchema,
} from "../../../shared/contracts/oauth-consent";
import { previewOAuthConsent } from "../../usecases/oauth-clients/preview-oauth-consent";
import type { OAuthClientRepository } from "../../usecases/ports/oauth-client-repository";
import type { V1Env } from "../api-env";
import { requireCookieSession } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { problemResponses, requestValidator } from "../openapi";
import { successResponse } from "../success-response";

/**
 * 同意画面の経路が使う実装。
 * D1のbindingと認可サーバーの設定は要求ごとの`env`から得るため、作成関数で受け取る。
 */
export interface OAuthConsentRouteDependencies {
  createOAuthClientRepository: (env: Env) => OAuthClientRepository;
  verifyOAuthQuery: (env: Env, oauthQuery: string) => Promise<boolean>;
}

/**
 * 同意画面の表示前の確認が受け付ける本文。
 * `oauthQuery`は、OAuth Providerが同意画面のURLへ付けた署名付きのクエリ（先頭の`?`を除く）とする。
 */
const oauthConsentPreviewRequestSchema = v.object({ oauthQuery: v.string() });

/**
 * Pointsの同意画面のAPIの経路を作る。
 * Cookieセッションだけで受け付け、退会済みの本人は共通の前処理で拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meoauth-consentpreview
 * @see ./oauth-consent-routes.worker.test.ts
 */
export function createOAuthConsentRoutes({
  createOAuthClientRepository,
  verifyOAuthQuery,
}: OAuthConsentRouteDependencies) {
  return new Hono<V1Env>().query(
    "/me/oauth-consent/preview",
    describeRoute({
      operationId: "previewOAuthConsent",
      summary: "Preview an OAuth consent request",
      description:
        "Verifies the signed query that the authorization server added to the consent page, and returns the public information of the client and the requested scopes.",
      responses: {
        200: {
          description: "Client and request to show on the consent page",
          content: { "application/json": { schema: resolver(oauthConsentPreviewBodySchema) } },
        },
        ...problemResponses({
          400: "Malformed request, or the signed query is tampered or expired",
          401: "Authentication required",
          403: "Account closed or request origin rejected",
          404: "Client not found or disabled",
          413: "Request body too large",
          415: "Content type unsupported",
          422: "Validation failed",
          429: "Rate limited",
        }),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", oauthConsentPreviewRequestSchema, validationHook),
    async (c) =>
      successResponse<OAuthConsentPreview>(
        c,
        await previewOAuthConsent(
          {
            oauthClients: createOAuthClientRepository(c.env),
            verifyOAuthQuery: (oauthQuery) => verifyOAuthQuery(c.env, oauthQuery),
          },
          c.req.valid("json").oauthQuery,
        ),
      ),
  );
}
