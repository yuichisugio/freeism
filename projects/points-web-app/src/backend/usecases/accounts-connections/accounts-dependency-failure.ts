import { AccountsDependencyError, type AccountsDependencyFailure } from "../ports/accounts-gateway";
import { UsecaseError, type UsecaseErrorCode, type UsecaseErrorDetails } from "../usecase-error";

/**
 * Accountsとのやり取りの失敗の理由ごとの、業務の失敗のコードと状態コード。
 * 通信の失敗・時間切れ・不正な応答は、同じ`DEPENDENCY_UNAVAILABLE`を503・504・502に分ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1adminaccounts-connections
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
const FAILURES: Record<
  AccountsDependencyFailure,
  { code: UsecaseErrorCode; status?: UsecaseErrorDetails["status"] }
> = {
  UNAVAILABLE: { code: "DEPENDENCY_UNAVAILABLE", status: 503 },
  TIMEOUT: { code: "DEPENDENCY_UNAVAILABLE", status: 504 },
  INVALID_RESPONSE: { code: "DEPENDENCY_UNAVAILABLE", status: 502 },
  CLIENT_UNAUTHORIZED: { code: "ACCOUNTS_CLIENT_UNAUTHORIZED" },
  CLIENT_REJECTED: { code: "ACCOUNTS_CLIENT_VERIFICATION_FAILED" },
  DISCOVERY_INVALID: { code: "ACCOUNTS_DISCOVERY_INVALID" },
};

/**
 * Accountsとのやり取りの失敗を業務の失敗に替えて投げ、それ以外の例外はそのまま投げる。
 * 待ち時間が分かる失敗は、`Retry-After`で返す値を付ける。
 * `promise.catch(rethrowAccountsFailure)`の形で使う。
 */
export function rethrowAccountsFailure(error: unknown): never {
  if (!(error instanceof AccountsDependencyError)) throw error;
  const { code, status } = FAILURES[error.reason];
  throw new UsecaseError(code, {
    ...(status === undefined ? {} : { status }),
    ...(error.retryAfter === null ? {} : { retryAfter: error.retryAfter }),
  });
}
