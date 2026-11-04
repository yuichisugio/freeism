import type { D1CallBudget } from "../ports/d1-call-budget";
import type { LogEntry, LogWriter } from "../ports/log-writer";
import {
  advanceDistribution,
  type AdvanceDistributionDependencies,
  type DistributionCompletion,
} from "./advance-distribution";

/**
 * 続きを進める処理が使う、分配のエンジンの依存と、失敗を書く構造化ログ。
 * `logContext`は、要求の続きなら実行環境と通信ID、日次Cronなら実行環境だけとする。
 */
export interface ContinueFollowUpsDependencies extends AdvanceDistributionDependencies {
  logWriter: LogWriter;
  logContext: Pick<LogEntry, "environment" | "requestId">;
}

/**
 * 冪等性の結果に残る続きを、元取引の位置`(referenceAt, originLedgerEntryId)`の順に進める。
 * 予算に届くか、元取引が未完了で止まったら、そこで`INCOMPLETE`を返し、全元取引を確定したら`COMPLETED`を返す。
 * 操作本体は確定済みのため、続きの読み出しや確定でD1などが失敗しても、構造化ログに残して`INCOMPLETE`を返す。
 * 元取引は操作の種類によらず続きの行から分かるため、どの操作の再送も同じ処理で進める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./continue-follow-ups.worker.test.ts
 */
export async function continueFollowUpsOfResult(
  deps: ContinueFollowUpsDependencies,
  idempotencyResultId: string,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  try {
    for (const originLedgerEntryId of await listOrigins(deps, budget, idempotencyResultId)) {
      const completion = await advanceDistribution(deps, { originLedgerEntryId }, budget, now);
      if (completion === "INCOMPLETE") return "INCOMPLETE";
    }
    return "COMPLETED";
  } catch {
    writeFailure(deps);
    return "INCOMPLETE";
  }
}

/**
 * 日次Cronで、全体の続きを元取引の位置`(referenceAt, originLedgerEntryId)`の古い順に、予算の中で進める。
 * 操作した本人の退会や権限の解除の後も進め、残りは次回の日次実行で進める。
 * 元取引が未完了で止まっても後の元取引へ進み、失敗したら構造化ログに残して後の元取引へ進む。
 * 止まった元取引の続きの行は残るため、その配る軸を計算元にする後の元取引は待機の判定で止まり、位置の順は崩れない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./continue-follow-ups.worker.test.ts
 */
export async function continueAllFollowUps(
  deps: ContinueFollowUpsDependencies,
  budget: D1CallBudget,
  now: number,
): Promise<void> {
  for (const originLedgerEntryId of await listOrigins(deps, budget)) {
    try {
      await advanceDistribution(deps, { originLedgerEntryId }, budget, now);
    } catch {
      writeFailure(deps);
    }
  }
}

// --------------------------------------------------

/**
 * 続きの元取引を、位置の古い順に読む。
 * 1つの元取引を進めるには1回以上の呼び出しが要るため、予算の残りの回数より多くは読まない。
 * 読んだ全件を確定できたなら、読み残しはない。
 */
function listOrigins(
  { distributions }: ContinueFollowUpsDependencies,
  budget: D1CallBudget,
  idempotencyResultId?: string,
): Promise<string[]> {
  return distributions.listFollowUpOrigins({
    idempotencyResultId,
    limit: budget.remainingCalls(),
  });
}

/**
 * 続きの失敗を構造化ログへ書く。
 * 例外の`message`には生のSQLが含まれ得るため、書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
function writeFailure({ logWriter, logContext }: ContinueFollowUpsDependencies): void {
  logWriter.write({
    level: "error",
    event: "FOLLOW_UP_FAILED",
    ...logContext,
    operation: "continueFollowUps",
    outcome: "FAILED",
    code: "INTERNAL_ERROR",
  });
}
