import { Hono } from "hono";
import { except } from "hono/combine";
import { contextStorage } from "hono/context-storage";
import { csrf } from "hono/csrf";
import { methodNotAllowed } from "hono/method-not-allowed";
import { prettyJSON } from "hono/pretty-json";

import { getAuth } from "../infrastructure/auth/auth";
import type { LogWriter } from "../usecases/ports/log-writer";
import type { ApiEnv, V1Env } from "./api-env";
import {
  authenticate,
  isAccountReopening,
  isDpopRequest,
  isPublicRead,
  rejectClosedAccount,
  requireSessionUser,
} from "./auth/authentication-middleware";
import { DATA_EXPORT_PATH } from "./routes/data-export-routes";
import { SETTLEMENT_DEBITS_PATH } from "./routes/settlement-routes";
import { createWellKnownRoutes } from "./routes/well-known-routes";
import {
  createErrorHandler,
  handleNotFound,
  respondMethodNotAllowed,
} from "./middleware/error-handlers";
import {
  AUTH_MANAGEMENT_PATHS,
  rateLimit,
  rateLimitAuthManagement,
  retryAfterForAuthRateLimit,
} from "./middleware/rate-limit-middleware";
import {
  exposeRequestId,
  issueRequestId,
  noStore,
  securityHeaders,
} from "./middleware/response-headers-middleware";

/**
 * Points APIのHonoアプリを組み立てる。
 * Better Authの認証APIは`/api/auth`、Points独自のAPIは`/api/v1`、認可サーバーと資源APIのメタデータは`/.well-known`の配下へ置き、`v1Routes`を`/api/v1`へ加える。
 * すべての応答に通信ID・セキュリティヘッダーを付け、`/api/*`の応答は保存させない。
 * 成功のJSONとProblem Detailsを整形し、整形済みのバイト列を返すJSONエクスポートは整形し直さない。
 * Better Authのフックが通信IDを監査ログへ入れられるよう、要求の文脈を`contextStorage()`で保つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#各領域の役割と依存関係
 */
export function createApiApp(v1Routes: Hono<V1Env>, { logWriter }: { logWriter: LogWriter }) {
  return new Hono<ApiEnv>()
    .use(contextStorage())
    .use(issueRequestId)
    .use(exposeRequestId)
    .use(securityHeaders)
    .use("/api/*", noStore)
    .use(except(["/api/auth/*", DATA_EXPORT_PATH], prettyJSON({ force: true })))
    .use("/api/auth/*", retryAfterForAuthRateLimit)
    .on(["GET", "POST"], AUTH_MANAGEMENT_PATHS, rateLimitAuthManagement)
    .on(["GET", "POST"], "/api/auth/*", (c) => getAuth(c.env).handler(c.req.raw))
    .route("/api/v1", createV1App(v1Routes))
    .route("/.well-known", createWellKnownRoutes())
    .notFound(handleNotFound)
    .onError(createErrorHandler(logWriter));
}

// --------------------------------------------------

/**
 * Points独自APIの共通の前処理を、`v1Routes`の経路へ掛ける。
 * Cookieセッションの要求だけ要求元を検査し、公開の取得を除いて本人認証を既定で求め、操作主体の枠で回数を数える。
 * DPoPのAccess Tokenの要求は、要求元の検査から外す。
 * 退会済みの本人は、再開の確認と確定だけを呼べる。
 * 一括精算は、本文の各落札者のAccess TokenとDPoP proofで認証し、呼び出し元のClient IDの枠で数えるため、共通の要求元の検査・本人認証・回数制限から外す。
 * 未対応のメソッドは、Better Authの404を405にしないようこのサブアプリだけで判定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#cookiecsrforigin
 */
function createV1App(v1Routes: Hono<V1Env>): Hono<V1Env> {
  const v1 = new Hono<V1Env>();
  return v1
    .use(methodNotAllowed({ app: v1, onMethodNotAllowed: respondMethodNotAllowed }))
    .use(except([isDpopRequest, SETTLEMENT_DEBITS_PATH], csrf()))
    .use(
      except(
        SETTLEMENT_DEBITS_PATH,
        authenticate,
        except(isPublicRead, requireSessionUser),
        except(isAccountReopening, rejectClosedAccount),
        rateLimit,
      ),
    )
    .route("/", v1Routes);
}
