import * as v from "valibot";

import type {
  AccountsIdentifier,
  AccountsResolution,
} from "../../domain/recipients/accounts-identity";
import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";
import {
  type AccountsResourceRequest,
  assertAccountsAvailable,
  queryAccountsResource,
} from "./accounts-http";

/**
 * 照合APIの応答の、入力1件の結果。
 * 未知の項目と、Pointsが使わない`identifier`・`errors`は読まない。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
const resolveResultSchema = v.variant("status", [
  v.object({ index: v.number(), status: v.literal("matched"), accountsUserId: v.string() }),
  v.object({ index: v.number(), status: v.literal("no_match"), accountsUserId: v.null() }),
  v.object({ index: v.number(), status: v.literal("invalid_input"), accountsUserId: v.null() }),
]);

/**
 * 照合APIの応答。
 */
const resolveResponseSchema = v.object({
  accountsOrigin: v.string(),
  results: v.array(resolveResultSchema),
});

/**
 * 照合APIの結果の状態と、ポートの照合結果の対応。
 */
const RESOLUTION_STATUSES = {
  matched: "MATCHED",
  no_match: "NO_MATCH",
  invalid_input: "INVALID_INPUT",
} as const;

/**
 * 照合API（`QUERY {origin}/api/v1/identities/resolve`）で識別子を照合し、入力の順に結果を返す。
 * 個別の照合結果を含む400は、結果として読む。
 * 応答のoriginと結果の件数・位置が要求と合わなければ`INVALID_RESPONSE`で失敗する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ./http-accounts-gateway.worker.test.ts
 */
export async function resolveAccountsIdentifiers(
  request: AccountsResourceRequest,
  identifiers: readonly AccountsIdentifier[],
): Promise<AccountsResolution[]> {
  const response = await queryAccountsResource(request, "/identities/resolve", { identifiers });
  const resolved = await readResolveResponse(assertAccountsAvailable(response));
  const isConsistent =
    resolved.accountsOrigin === request.endpoint.origin &&
    resolved.results.length === identifiers.length &&
    resolved.results.every((result, index) => result.index === index);
  if (!isConsistent) throw new AccountsDependencyError("INVALID_RESPONSE");
  return resolved.results.map((result) =>
    result.status === "matched"
      ? { status: "MATCHED", accountsUserId: result.accountsUserId }
      : { status: RESOLUTION_STATUSES[result.status] },
  );
}

// --------------------------------------------------

/**
 * 照合APIの応答を、HTTPの状態で分類してから読む。
 * - 200と、個別の照合結果を含む400は、結果として読む。
 * - 401・403はクライアントの拒否、要求全体の400と413・415は一時的な失敗とする。
 * - それ以外の状態と、読めない200は`INVALID_RESPONSE`とする。
 */
async function readResolveResponse(
  response: Response,
): Promise<v.InferOutput<typeof resolveResponseSchema>> {
  switch (response.status) {
    case 401:
    case 403:
      throw new AccountsDependencyError("CLIENT_UNAUTHORIZED");
    case 413:
    case 415:
      throw new AccountsDependencyError("UNAVAILABLE");
    case 200:
    case 400: {
      const body: unknown = await response.json().catch(() => undefined);
      const parsed = v.safeParse(resolveResponseSchema, body);
      if (parsed.success) return parsed.output;
      throw new AccountsDependencyError(
        response.status === 400 ? "UNAVAILABLE" : "INVALID_RESPONSE",
      );
    }
    default:
      throw new AccountsDependencyError("INVALID_RESPONSE");
  }
}
