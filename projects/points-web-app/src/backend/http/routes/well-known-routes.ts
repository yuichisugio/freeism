import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { Hono } from "hono";

import { getAuth } from "../../infrastructure/auth/auth";
import { POINTS_SCOPES } from "../../../shared/utils/oauth-scopes";
import { pointsApiResource } from "../../infrastructure/auth/oauth-provider-options";
import type { ApiEnv } from "../api-env";

/**
 * 認可サーバーと資源APIのメタデータ（`/.well-known/*`）の経路を作る。
 * Better Authは`/api/auth`の配下で動くため、issuerのPointsのoriginの直下で、OAuth Providerの標準のメタデータ関数を公開する。
 * Points APIの資源メタデータは、標準の`getProtectedResourceMetadata`で作る。
 * 回数制限の対象外とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 * @see ../../infrastructure/auth/oauth-provider.worker.test.ts
 */
export function createWellKnownRoutes() {
  return new Hono<ApiEnv>()
    .get("/openid-configuration", (c) =>
      oauthProviderOpenIdConfigMetadata(getAuth(c.env))(c.req.raw),
    )
    .get("/oauth-authorization-server", (c) =>
      oauthProviderAuthServerMetadata(getAuth(c.env))(c.req.raw),
    )
    .get("/oauth-protected-resource/api/v1", async (c) =>
      c.json(
        await oauthProviderResourceClient(getAuth(c.env))
          .getActions()
          .getProtectedResourceMetadata({
            resource: pointsApiResource(c.env.APP_ORIGIN),
            scopes_supported: [...POINTS_SCOPES],
            bearer_methods_supported: ["header"],
            dpop_bound_access_tokens_required: true,
          }),
      ),
    );
}
