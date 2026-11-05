import { createResourceServerChallenge } from "@better-auth/oauth-provider";
import { APIError, isAPIError } from "better-auth/api";
import {
  createDpopReplayStore,
  type DpopReplayStore,
  parseAccessTokenAuthorization,
  type ResourceRequestInput,
  verifyAccessTokenRequest,
} from "better-auth/oauth2";

import { getAuth } from "./auth";
import { DPOP_SIGNING_ALGORITHMS, pointsApiResource } from "./oauth-provider-options";

/**
 * 検証したAccess Tokenの、本人・クライアント・scope。
 */
export interface VerifiedAccessToken {
  userId: string;
  clientId: string;
  scopes: readonly string[];
}

/**
 * Access TokenかDPoP proofが無効であることを表す失敗。
 * `challenge`は、401の`WWW-Authenticate`へ返す、資源サーバーの標準のチャレンジとする。
 */
export class InvalidAccessTokenError extends Error {
  constructor(readonly challenge: string) {
    super("Invalid access token");
    this.name = "InvalidAccessTokenError";
  }
}

/**
 * `Authorization`ヘッダーが、DPoP方式のAccess Tokenかを判定する。
 * `csrf()`の除外の条件にも使うため、同期関数にする。
 */
export function isDpopAuthorization(authorization: string | undefined): boolean {
  return parseAccessTokenAuthorization(authorization)?.scheme === "DPoP";
}

/**
 * Points APIの資源への要求のAccess TokenとDPoP proofを、標準の`verifyAccessTokenRequest`で1回検証する。
 * JWTの署名はPointsの`/api/auth/jwks`の公開鍵で、issuer・audience・期限・`typ`・DPoPの鍵結合・`htm`・`htu`・`ath`を確かめる。
 * DPoP proofの再送は、指定しなければBetter Authの`verification`へ予約する標準の保存先で検知する。
 * 精算のように要求の本文からTokenを受け取る経路は、`input`を組み立て、再送の記録をまとめる保存先へ替える。
 * 無効なら、標準のチャレンジを付けた`InvalidAccessTokenError`を投げる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 * @see ../../http/auth/oauth-authentication.worker.test.ts
 */
export async function verifyPointsAccessToken(
  env: Env,
  input: ResourceRequestInput,
  replayStore?: DpopReplayStore,
): Promise<VerifiedAccessToken> {
  const origin = env.APP_ORIGIN;
  let payload: Awaited<ReturnType<typeof verifyAccessTokenRequest>>;
  try {
    payload = await verifyAccessTokenRequest(input, {
      jwksUrl: `${origin}/api/auth/jwks`,
      verifyOptions: { issuer: origin, audience: pointsApiResource(origin), typ: "at+jwt" },
      dpop: {
        replayStore:
          replayStore ?? createDpopReplayStore((await getAuth(env).$context).internalAdapter),
        signingAlgorithms: DPOP_SIGNING_ALGORITHMS,
      },
    });
  } catch (error) {
    // 公開する署名鍵が2つ以上のとき、標準の検証は`kid`のない（または文字列でない）Tokenを基盤の失敗として投げるため、無効なTokenとする。
    // joseはPointsの直接の依存でなく版が同居するため、クラスでなく`code`で判定する。
    if ((error as { code?: unknown }).code === "ERR_JWKS_MULTIPLE_MATCHING_KEYS") {
      throw rejectedAccessTokenError(origin, "invalid access token");
    }
    throw invalidAccessTokenErrorOf(error, origin) ?? error;
  }
  // Pointsが発行する利用者委任のTokenは、本人の`sub`・クライアントの`azp`・`scope`を必ず持つ。
  // 標準の検証が`azp`を`client_id`へ写す。
  return {
    userId: payload.sub!,
    clientId: payload.client_id as string,
    scopes: (payload.scope as string).split(" "),
  };
}

/**
 * 有効なTokenでも、本人の状態や同意で受け付けないときの`InvalidAccessTokenError`を作る。
 * チャレンジは、Token自体が無効なときと同じ標準の形にする。
 */
export function rejectedAccessTokenError(origin: string, reason: string): InvalidAccessTokenError {
  // 認証の失敗（UNAUTHORIZED）からは、必ずチャレンジを作る。
  return invalidAccessTokenErrorOf(new APIError("UNAUTHORIZED", { message: reason }), origin)!;
}

// --------------------------------------------------

/**
 * 認証の失敗から、標準の資源サーバーのチャレンジを付けた`InvalidAccessTokenError`を作る。
 * DPoP proofの失敗はDPoPのチャレンジ、それ以外は資源メタデータを示すチャレンジとする。
 * 認証の失敗でなければ`undefined`を返す。
 */
function invalidAccessTokenErrorOf(
  error: unknown,
  origin: string,
): InvalidAccessTokenError | undefined {
  const challenge = createResourceServerChallenge(
    withChallengeSafeDescription(error),
    pointsApiResource(origin),
    { dpopSigningAlgorithms: DPOP_SIGNING_ALGORITHMS },
  );
  if (challenge?.status !== "UNAUTHORIZED") return undefined;
  return new InvalidAccessTokenError(new Headers(challenge.headers).get("www-authenticate") ?? "");
}

/**
 * 標準のチャレンジの`error_description`が受け付けない文字（`"`・`\`・ASCII以外・制御文字）を`'`へ置き換えた失敗を返す。
 * 標準のDPoP proofの検証は、joseの失敗の文面（要求者が決める`crit`の値を含む）をそのまま説明に入れるため。
 * @see ../../http/auth/oauth-authentication.worker.test.ts
 */
function withChallengeSafeDescription(error: unknown): unknown {
  if (!isAPIError(error) || typeof error.body?.error_description !== "string") return error;
  const description = error.body.error_description.replace(/[^\x20-\x21\x23-\x5b\x5d-\x7e]/g, "'");
  return new APIError(error.status, {
    ...error.body,
    message: description,
    error_description: description,
  });
}
