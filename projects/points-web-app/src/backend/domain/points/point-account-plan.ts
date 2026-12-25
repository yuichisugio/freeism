import BigNumber from "bignumber.js";

import { isWithinAmountDigits } from "../money/amount";

/**
 * 本人と評価軸の組で口座を識別する。
 */
export interface AccountRef {
  userId: string;
  evaluationCriterionId: string;
}

/**
 * 口座を`Map`で引くためのキー。
 * `accountKeyOf`で作る。
 */
export type AccountKey = string;

/**
 * 保存済みの口座の残高・累計評価額と、競合検査に使う`version`。
 */
export interface AccountState {
  balance: BigNumber;
  evaluationTotal: BigNumber;
  version: number;
}

/**
 * 本人の口座へ反映する1行分の増減。
 * `requiresSufficientBalance`の増減は、反映した後の残高が0以上でなければ拒否する。
 */
export interface AccountReflection extends AccountRef {
  deltaAmount: BigNumber;
  affectsEvaluationTotal: boolean;
  requiresSufficientBalance: boolean;
}

/**
 * 1つの口座へ保存する最終値。
 * `expectedVersion`は読んだ口座の`version`とし、読んだ時点で口座がなければ`null`とする。
 */
export interface AccountWrite extends AccountRef {
  expectedVersion: number | null;
  balance: BigNumber;
  evaluationTotal: BigNumber;
}

/**
 * 口座の最終値の計算結果。
 * 拒否では、拒否の理由と、その理由になった口座を返す。
 */
export type AccountPlan =
  | { ok: true; writes: AccountWrite[] }
  | ({ ok: false; reason: "INSUFFICIENT_BALANCE" | "AMOUNT_OUT_OF_RANGE" } & AccountRef);

/**
 * 口座を`Map`で引くためのキーを作る。
 */
export function accountKeyOf(userId: string, evaluationCriterionId: string): AccountKey {
  return JSON.stringify([userId, evaluationCriterionId]);
}

/**
 * 増減を渡された順に口座へ足し、口座ごとに1件の最終値へまとめる。
 * 残高の不足は増減ごとに検査し、途中で不足する消費は後の増額で足りても拒否する。
 * 増減額と口座の最終値は、金額の桁の上限で検査する。
 * `current`にない口座は、残高・累計評価額を0として始める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#履歴受領集計値の更新
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#引き落としの検査と拒否
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額の検査
 * @see ./point-account-plan.test.ts
 */
export function planAccountChanges(
  current: ReadonlyMap<AccountKey, AccountState>,
  reflections: readonly AccountReflection[],
): AccountPlan {
  const writes = new Map<AccountKey, AccountWrite>();
  for (const reflection of reflections) {
    const { userId, evaluationCriterionId, deltaAmount } = reflection;
    if (!isWithinAmountDigits(deltaAmount)) {
      return { ok: false, reason: "AMOUNT_OUT_OF_RANGE", userId, evaluationCriterionId };
    }
    const key = accountKeyOf(userId, evaluationCriterionId);
    const write =
      writes.get(key) ?? initialWrite({ userId, evaluationCriterionId }, current.get(key));
    const balance = write.balance.plus(deltaAmount);
    if (reflection.requiresSufficientBalance && balance.isLessThan(0)) {
      return { ok: false, reason: "INSUFFICIENT_BALANCE", userId, evaluationCriterionId };
    }
    const evaluationTotal = reflection.affectsEvaluationTotal
      ? write.evaluationTotal.plus(deltaAmount)
      : write.evaluationTotal;
    writes.set(key, { ...write, balance, evaluationTotal });
  }
  const outOfRange = [...writes.values()].find(
    (write) => !isWithinAmountDigits(write.balance) || !isWithinAmountDigits(write.evaluationTotal),
  );
  if (outOfRange !== undefined) {
    const { userId, evaluationCriterionId } = outOfRange;
    return { ok: false, reason: "AMOUNT_OUT_OF_RANGE", userId, evaluationCriterionId };
  }
  return { ok: true, writes: [...writes.values()] };
}

/**
 * 口座の最終値を、次の計算が読む口座の状態へ反映した新しい表を返す。
 * 行順に計算するCSVで、先の行の結果（先に受け取ったポイントなど）を後の行の計算へ反映するために使う。
 * `version`は、確定で保存される値（読んだ値の次、新しい口座は1）とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 * @see ./point-account-plan.test.ts
 */
export function applyAccountWrites(
  current: ReadonlyMap<AccountKey, AccountState>,
  writes: readonly AccountWrite[],
): Map<AccountKey, AccountState> {
  const applied = new Map(current);
  for (const {
    userId,
    evaluationCriterionId,
    expectedVersion,
    balance,
    evaluationTotal,
  } of writes) {
    applied.set(accountKeyOf(userId, evaluationCriterionId), {
      balance,
      evaluationTotal,
      version: (expectedVersion ?? 0) + 1,
    });
  }
  return applied;
}

/**
 * 行ごとに計算した口座の最終値を、口座ごとに1件へまとめる。
 * 照合する`expectedVersion`は口座を最初に書いた行の値、残高・累計評価額は最後に書いた行の値とし、口座を最初に書いた順に並べる。
 * 行順に計算するCSVで、`applyAccountWrites()`で先の行を反映して計算した複数の行を、1回の確定にまとめるために使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 * @see ./point-account-plan.test.ts
 */
export function mergeAccountWrites(writes: readonly AccountWrite[]): AccountWrite[] {
  const merged = new Map<AccountKey, AccountWrite>();
  for (const write of writes) {
    const key = accountKeyOf(write.userId, write.evaluationCriterionId);
    const first = merged.get(key);
    merged.set(
      key,
      first === undefined ? write : { ...write, expectedVersion: first.expectedVersion },
    );
  }
  return [...merged.values()];
}

// --------------------------------------------------

/**
 * 口座へ最初の増減を足す前の書き込みを、読んだ現在値から作る。
 */
function initialWrite(ref: AccountRef, state: AccountState | undefined): AccountWrite {
  if (state === undefined) {
    return {
      ...ref,
      expectedVersion: null,
      balance: new BigNumber(0),
      evaluationTotal: new BigNumber(0),
    };
  }
  return {
    ...ref,
    expectedVersion: state.version,
    balance: state.balance,
    evaluationTotal: state.evaluationTotal,
  };
}
