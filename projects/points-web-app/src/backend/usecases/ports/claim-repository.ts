import type BigNumber from "bignumber.js";

import type { ClaimRecipients, ClaimTarget } from "../../domain/claims/claim";
import type { ClosureAxis } from "../../domain/distribution/correction-closure";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  AccountKey,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";

/**
 * 受領の計画に使う、1回の読み出しの結果。
 * `targets`は宛先が一致した未受領の対象を`(対象月, 初回登録日時, 初回履歴ID)`の順に持ち、採用の判定はまだしない。
 * `accounts`は受領する本人の全口座、`latestPositionAt`は元取引と訂正の契機の位置の最も後の時刻（なければ0）とする。
 */
export interface ClaimSnapshot {
  targets: ClaimTarget[];
  accounts: Map<AccountKey, AccountState>;
  latestPositionAt: number;
}

/**
 * 受領本体の確定。
 * `receivedAt`は受領の時刻（受領の契機の基準時刻）とし、どの元取引・契機の時刻とも重ならない値にする。
 * `targets`は受領する対象を処理の順に持ち、先頭を代表の初回行とする。
 * 対象の評価軸と現在額は、本人へのポイントの結果の通知に使う。
 * `receipt`は、代表の初回行へ保存する、照合したAccountsユーザーと受領の通信IDとする。
 */
export interface ClaimCommit {
  userId: string;
  receivedAt: number;
  receipt: { accountsOrigin: string; accountsUserId: string; requestId: string };
  targets: readonly Pick<
    ClaimTarget,
    "id" | "version" | "lastLedgerEntryId" | "evaluationCriterionId" | "currentAmount"
  >[];
  accountWrites: readonly AccountWrite[];
  triggerId: string;
  seeds: readonly ClosureAxis[];
  result: IdempotencyResult;
}

/**
 * 受領本体の確定の結果。
 * `CONFLICT`は、読んだ後に、位置が受領の時刻以後の元取引か契機ができた、対象が受領・更新・訂正された、口座が更新された場合とする。
 */
export type ClaimCommitOutcome = "COMMITTED" | "CONFLICT";

/**
 * 受領の対象の読み出しと、受領本体の確定先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#アカウント紐付け時のポイント付与
 */
export interface ClaimRepository {
  /**
   * 宛先が一致する未受領の対象と、本人の口座・最も後の位置を、1回の読み出しで返す。
   * 受取先キーは未受領の対象の部分索引、URLは補助表から引き、どちらかで一致した対象を1件ずつ返す。
   */
  findClaimSnapshot(userId: string, recipients: ClaimRecipients): Promise<ClaimSnapshot>;

  /**
   * 受領本体を、位置と対象ごとの検査・対象の受領の列・全行の本人・口座・受領の契機・冪等性の結果の1回のbatchで確定する。
   * 文の数は対象の件数によらず一定とする。
   */
  commitClaim(commit: ClaimCommit): Promise<ClaimCommitOutcome>;

  /**
   * 対象のない受領の冪等性の結果を保存する。
   */
  saveResult(result: IdempotencyResult): Promise<void>;

  /**
   * 冪等性の結果が作った受領の契機が、時刻`since`以後に本人へ書いた行の増減額を、評価軸ごとに合計して返す。
   */
  sumTriggerDeltas(query: {
    idempotencyResultId: string;
    userId: string;
    since: number;
  }): Promise<Map<string, BigNumber>>;
}
