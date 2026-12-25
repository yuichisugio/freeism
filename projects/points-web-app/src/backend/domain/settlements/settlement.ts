import BigNumber from "bignumber.js";

import { recipientKeyOf } from "../distribution/recipient-key";
import type { EvaluationCriterionStatus } from "../evaluation-criteria/evaluation-criterion";
import { createPrefixedId } from "../ids/prefixed-id";
import { formatAmount } from "../money/amount";
import {
  type AccountKey,
  accountKeyOf,
  type AccountRef,
  type AccountState,
  type AccountWrite,
} from "../points/point-account-plan";
import type { NewLedgerEntry } from "../points/point-ledger-entry";
import type { PointsStatus } from "../users/points-user";

/**
 * 精算の明細の1件。
 * 引き落とす評価軸と、0以上の必要額を持つ。
 */
export interface SettlementComponent {
  evaluationCriterionId: string;
  requiredAmount: BigNumber;
}

/**
 * Access Tokenを検証した落札者。
 * `userId`は検証済みのTokenの`sub`が示す支払名義とする。
 */
export interface SettlementWinner {
  userId: string;
  components: readonly SettlementComponent[];
}

/**
 * 支払名義の今の利用状態・ログイン停止と、呼び出し元のクライアントへの同意のscope。
 * 同意がなければ`consentScopes`を`null`とする。
 */
export interface SettlementPayer {
  pointsStatus: PointsStatus;
  banned: boolean;
  consentScopes: readonly string[] | null;
}

/**
 * 精算の判定に使う、互いに整合する現在の状態。
 * `criterionStatuses`は存在する評価軸だけ、`accounts`は存在する口座だけを持つ。
 */
export interface SettlementState {
  criterionStatuses: ReadonlyMap<string, EvaluationCriterionStatus>;
  payers: ReadonlyMap<string, SettlementPayer>;
  accounts: ReadonlyMap<AccountKey, AccountState>;
}

/**
 * 落札者ごとの拒否の理由。
 */
export type SettlementRejectionReason = "AUTHORIZATION_UNAVAILABLE" | "INSUFFICIENT_BALANCE";

/**
 * 拒否した落札者の、`winners`での0始まりの位置と理由。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1settlement-debits
 */
export interface RejectedWinner {
  index: number;
  reason: SettlementRejectionReason;
}

/**
 * 同じ本人・同じ評価軸の必要額を合算した引き落とし。
 * `winnerIndexes`は、合算に含めた落札者の位置とする。
 */
export interface SettlementDebit extends AccountRef {
  amount: BigNumber;
  winnerIndexes: number[];
}

/**
 * 精算の判定の結果。
 * 要求全体の拒否は`RESOURCE_NOT_FOUND`か`EVALUATION_CRITERION_INACTIVE`、落札者ごとの拒否は`rejectedWinners`を持つ。
 * 落札者ごとの拒否で認可のない落札者がいれば、全体の理由を`AUTHORIZATION_UNAVAILABLE`とする。
 */
export type SettlementJudgement =
  | { ok: true; debits: SettlementDebit[] }
  | { ok: false; reason: "RESOURCE_NOT_FOUND" | "EVALUATION_CRITERION_INACTIVE" }
  | { ok: false; reason: SettlementRejectionReason; rejectedWinners: RejectedWinner[] };

/**
 * 精算を確定する履歴の行と、口座の最終値。
 */
export interface SettlementCommitPlan {
  entries: NewLedgerEntry[];
  accountWrites: AccountWrite[];
}

/**
 * 支払名義に精算を許すOAuthの業務scope。
 * Access Tokenと、呼び出し元への同意の両方に求める。
 */
export const SETTLEMENT_SCOPE = "points:edit";

/**
 * 再送の照合に使う、落札者を正規化した値を返す。
 * 落札者は要求の順のまま、明細は評価軸ID順にそろえ、必要額は表記を統一した文字列にする。
 * Access TokenとDPoP proofは、照合から外すため含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ./settlement.test.ts
 */
export function normalizeSettlementWinners(winners: readonly SettlementWinner[]) {
  return winners.map(({ userId, components }) => ({
    userId,
    components: sortedComponentsOf(components).map(({ evaluationCriterionId, requiredAmount }) => ({
      evaluationCriterionId,
      requiredAmount: formatAmount(requiredAmount),
    })),
  }));
}

/**
 * 精算を、現在の状態で検証する。
 * 検査は、評価軸の存在（404）、評価軸の稼働（409 `EVALUATION_CRITERION_INACTIVE`）、落札者ごとの認可と残高の順とする。
 * 認可は、利用中・ログイン停止なし・呼び出し元への同意が`points:edit`を含むことを求め、満たさない本人の全名義を拒否する。
 * 残高は、同じ本人・同じ評価軸で合算した必要額を実残高と比べ、足りない合計に含めた全名義を拒否する。
 * 口座がない組は残高0とし、負の残高は必要額0でも不足とする。
 * 評価軸の公開範囲と、必要額が現在の最小単位の倍数かは見ない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ./settlement.test.ts
 */
export function judgeSettlement(
  winners: readonly SettlementWinner[],
  state: SettlementState,
): SettlementJudgement {
  const criterionIds = new Set(
    winners.flatMap(({ components }) => components.map((c) => c.evaluationCriterionId)),
  );
  const statuses = [...criterionIds].map((id) => state.criterionStatuses.get(id));
  if (statuses.includes(undefined)) return { ok: false, reason: "RESOURCE_NOT_FOUND" };
  if (statuses.includes("INACTIVE")) return { ok: false, reason: "EVALUATION_CRITERION_INACTIVE" };

  const reasons = new Map<number, SettlementRejectionReason>();
  winners.forEach(({ userId }, index) => {
    if (!canPay(state.payers.get(userId))) reasons.set(index, "AUTHORIZATION_UNAVAILABLE");
  });
  const debits = settlementDebitsOf(winners);
  for (const debit of debits) {
    const balance =
      state.accounts.get(accountKeyOf(debit.userId, debit.evaluationCriterionId))?.balance ??
      new BigNumber(0);
    if (balance.isGreaterThanOrEqualTo(debit.amount)) continue;
    for (const index of debit.winnerIndexes) {
      if (!reasons.has(index)) reasons.set(index, "INSUFFICIENT_BALANCE");
    }
  }
  if (reasons.size === 0) return { ok: true, debits };
  const rejectedWinners = [...reasons]
    .map(([index, reason]) => ({ index, reason }))
    .sort((left, right) => left.index - right.index);
  const reason = rejectedWinners.some((rejected) => rejected.reason === "AUTHORIZATION_UNAVAILABLE")
    ? "AUTHORIZATION_UNAVAILABLE"
    : "INSUFFICIENT_BALANCE";
  return { ok: false, reason, rejectedWinners };
}

/**
 * 判定を通った引き落としから、確定する履歴の行と口座の最終値を作る。
 * 合計が0の引き落としは、行も口座も作らない。
 * 行は消費として累計評価額へ反映せず、本人へ確定の時刻で帰属させる。
 * 最初の行を元取引の初回行とし、呼び出し元のClient IDと通信IDは最初の行だけに入れる。
 * 操作者の本人はいないため、操作者を入れない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ./settlement.test.ts
 */
export function planSettlementCommit(
  debits: readonly SettlementDebit[],
  accounts: ReadonlyMap<AccountKey, AccountState>,
  {
    clientId,
    requestId,
    committedAt,
  }: { clientId: string; requestId: string; committedAt: number },
): SettlementCommitPlan {
  const charged = debits.filter(({ amount }) => !amount.isZero());
  const originId = createPrefixedId("ledger");
  const entries = charged.map(({ userId, evaluationCriterionId, amount }, position) => {
    const id = position === 0 ? originId : createPrefixedId("ledger");
    const entry: NewLedgerEntry = {
      id,
      entryType: "SETTLEMENT_DEBIT",
      evaluationCriterionId,
      deltaAmount: amount.negated(),
      affectsEvaluationTotal: false,
      originLedgerEntryId: originId,
      targetLedgerEntryId: id,
      recipientKey: recipientKeyOf({ type: "USER", userId }),
      userId,
      receivedAt: committedAt,
    };
    return position === 0 ? { ...entry, requestId, settlementClientId: clientId } : entry;
  });
  // 判定で残高が必要額以上であることを確かめたため、0でない引き落としの口座は必ずある。
  const accountWrites = charged.map(({ userId, evaluationCriterionId, amount }) => {
    const account = accounts.get(accountKeyOf(userId, evaluationCriterionId))!;
    return {
      userId,
      evaluationCriterionId,
      expectedVersion: account.version,
      balance: account.balance.minus(amount),
      evaluationTotal: account.evaluationTotal,
    };
  });
  return { entries, accountWrites };
}

// --------------------------------------------------

/**
 * 支払名義が、精算を許すかを判定する。
 */
function canPay(payer: SettlementPayer | undefined): boolean {
  return (
    payer !== undefined &&
    payer.pointsStatus === "ACTIVE" &&
    !payer.banned &&
    payer.consentScopes?.includes(SETTLEMENT_SCOPE) === true
  );
}

/**
 * 落札者の明細を、同じ本人・同じ評価軸ごとに合算する。
 * 落札者の順、明細の評価軸ID順で最初に現れた順に並べる。
 */
function settlementDebitsOf(winners: readonly SettlementWinner[]): SettlementDebit[] {
  const debits = new Map<AccountKey, SettlementDebit>();
  winners.forEach(({ userId, components }, index) => {
    for (const { evaluationCriterionId, requiredAmount } of sortedComponentsOf(components)) {
      const key = accountKeyOf(userId, evaluationCriterionId);
      const debit = debits.get(key);
      if (debit === undefined) {
        debits.set(key, {
          userId,
          evaluationCriterionId,
          amount: requiredAmount,
          winnerIndexes: [index],
        });
      } else {
        debit.amount = debit.amount.plus(requiredAmount);
        if (!debit.winnerIndexes.includes(index)) debit.winnerIndexes.push(index);
      }
    }
  });
  return [...debits.values()];
}

/**
 * 明細を、評価軸ID順に並べた写しを返す。
 */
function sortedComponentsOf(components: readonly SettlementComponent[]): SettlementComponent[] {
  return components.toSorted((left, right) =>
    left.evaluationCriterionId < right.evaluationCriterionId
      ? -1
      : left.evaluationCriterionId > right.evaluationCriterionId
        ? 1
        : 0,
  );
}
