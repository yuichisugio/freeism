import {
  type DistributionProgress,
  matchesCommittedRows,
  type PlannedDistributionRow,
  rebuildDistributionProgress,
  takeCommitUnit,
  uncommittedRowsOf,
} from "../../domain/distribution/commit-units";
import {
  resumedDistributorOfForest,
  traverseDistributionForest,
} from "../../domain/distribution/distribution-forest";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "../../domain/distribution/distribution-limits";
import { recipientColumnsOf } from "../../domain/distribution/recipient-key";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { fromTicks } from "../../domain/money/amount-ticks";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";
import { type AccountReflection, planAccountChanges } from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type { DistributionOrigin, DistributionRepository } from "../ports/distribution-repository";
import type { LogEntry, LogWriter } from "../ports/log-writer";
import { DepthLoader } from "./distribution-depth-loader";

/**
 * 元取引の分配の進み具合。
 * 全段階を確定したら`COMPLETED`、残りがあれば`INCOMPLETE`とする。
 */
export type DistributionCompletion = "COMPLETED" | "INCOMPLETE";

/**
 * 分配のエンジンが使う保存先と、子パッケージのバージョンと構成の読み出し先と、続きの失敗を書く構造化ログ。
 * `logContext`は、要求の続きなら実行環境と通信ID、日次Cronなら実行環境だけとする。
 */
export interface AdvanceDistributionDependencies {
  distributions: DistributionRepository;
  pointPackages: PointPackageVersionSource;
  logWriter: LogWriter;
  logContext: Pick<LogEntry, "environment" | "requestId">;
}

/**
 * 続きの失敗の構造化ログの`code`。
 * `DISTRIBUTION_RESUME_MISMATCH`は、再開で計算し直した分配元が確定済みの行と食い違った場合とする。
 */
export type FollowUpFailureCode = "INTERNAL_ERROR" | "DISTRIBUTION_RESUME_MISMATCH";

/**
 * 元取引と確定済みの行の読み出し（1回のbatch）の呼び出し回数。
 */
const ORIGIN_READ_CALLS = 1;

/**
 * 1回の確定（口座の読み出しとbatch）の呼び出し回数。
 */
const COMMIT_CALLS = 2;

/**
 * 元取引の分配・再分配を、確定済みの行の続きから、1回のWorkerの実行の予算の中で進める。
 * 元取引の基準時刻の設定で木を組み直し、受取段階が1回の上限に満ちるごとに1回のbatchで確定する。
 * 代用評価の組は、受取先キーの順の根ごとの木を森として走査し、後の根の重みに前の根の木を含める。
 * 本人が分からない根は受領まで、0・負の根は分配しないため、正の本人の根の木だけが段階を持つ。
 * 訂正の契機が組を回をまたいで作っている途中の間は、根が揃うまで何も確定せずに`INCOMPLETE`を返す。
 * 各回のbatchで、その実行で重みを読んだ計算元の軸を記録し、行を書かずに終わる分配も完了の回で記録する。
 * 全段階を確定した回では、同じbatchで続きの行を消し、冪等性の結果を完了にする。
 * 重みの文脈は元取引の位置とし、契機の位置が元取引より前の訂正の行だけを重みに数える。
 * D1の呼び出しが予算に届きそうなとき、位置が前の未完了の元取引を待つとき、確定に失敗したときは、確定済みの回までで`INCOMPLETE`を返す。
 * 再開では、確定済みの行を持つ最後の根の木の、確定済みの行を持つ最後の分配元を、その実行で読んだ設定と重みで計算し直す。
 * 計算し直した結果が確定済みの行と鍵と額で食い違ったら、重ねて確定しないよう、何も確定せずに構造化ログへ書いて`INCOMPLETE`を返す。
 * 続きの行がない元取引と、基準時刻以下の配る軸のバージョンがない元取引は、`findOrigin`が`null`を返すため、何も確定せずに`COMPLETED`を返す。
 * `now`は確定の時刻とし、元取引の基準時刻より前なら基準時刻を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配再分配訂正の共通ルール
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./advance-distribution.worker.test.ts
 */
export async function advanceDistribution(
  deps: AdvanceDistributionDependencies,
  { originLedgerEntryId }: { originLedgerEntryId: string },
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  if (budget.remainingCalls() < ORIGIN_READ_CALLS) return "INCOMPLETE";
  const origin = await deps.distributions.findOrigin(originLedgerEntryId);
  if (origin === null) return "COMPLETED";
  if (origin.rootsPending) return "INCOMPLETE";
  const { mode, unitTicks } = origin;
  const trees = origin.roots.map((root) => rebuildDistributionProgress(root, origin.committedRows));
  const progress = mergedProgressOf(trees);
  const loader = new DepthLoader(deps, origin, budget, {
    reservedCalls: COMMIT_CALLS,
    waitsForEarlierOrigins: true,
  });
  const committer = new UnitCommitter(
    deps.distributions,
    origin,
    progress,
    budget,
    Math.max(now, origin.referenceAt),
    loader,
  );

  // 再開では、最初の段階が、確定済みの行を持つ最後の分配元を計算し直した段階になる。
  let resumed = resumedDistributorOfForest(trees);
  let pending: PlannedDistributionRow[][] = [];
  let pendingCredits = 0;
  for await (const stage of traverseDistributionForest(trees, { mode, unitTicks }, (request) =>
    loader.load(request),
  )) {
    if (resumed !== null) {
      if (!matchesCommittedRows(resumed, stage, mode, progress)) return stopOnResumeMismatch(deps);
      resumed = null;
    }
    const stageRows = uncommittedRowsOf([stage], mode, progress);
    pending.push(...stageRows);
    pendingCredits += countCredits(stageRows.flat());
    // 受取段階が1回の上限を超えたら、上限に収まる分を確定し、残りを次の回へ持ち越す。
    while (pendingCredits > COMMIT_UNIT_RECEIPT_STAGE_LIMIT) {
      const { rows, rest } = takeCommitUnit(pending);
      if (!(await committer.commit(rows, false))) return "INCOMPLETE";
      pending = rest;
      pendingCredits = countCredits(rest.flat());
    }
  }
  const completes = !loader.stopped;
  // 最後まで走査して段階が返らなかったなら、計算し直した分配元は分配を始めなくなった。
  if (resumed !== null && completes) return stopOnResumeMismatch(deps);
  const rows = pending.flat();
  if (rows.length === 0 && !completes) return "INCOMPLETE";
  const committed = await committer.commit(rows, completes);
  return committed && completes ? "COMPLETED" : "INCOMPLETE";
}

/**
 * 続きの失敗を構造化ログへ書く。
 * 例外の`message`には生のSQLが含まれ得るため、書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export function writeFollowUpFailure(
  { logWriter, logContext }: Pick<AdvanceDistributionDependencies, "logWriter" | "logContext">,
  code: FollowUpFailureCode,
): void {
  logWriter.write({
    level: "error",
    event: "FOLLOW_UP_FAILED",
    ...logContext,
    operation: "continueFollowUps",
    outcome: "FAILED",
    code,
  });
}

/**
 * 本人への行を、口座へ反映する増減にする。
 * 分配・代用評価の行は残高で拒否せず、増減0の行は口座を変えないため反映しない。
 */
export function ledgerReflectionOf(entry: NewLedgerEntry): AccountReflection[] {
  if (entry.userId === undefined || entry.deltaAmount.isZero()) return [];
  return [
    {
      userId: entry.userId,
      evaluationCriterionId: entry.evaluationCriterionId,
      deltaAmount: entry.deltaAmount,
      affectsEvaluationTotal: entry.affectsEvaluationTotal,
      requiresSufficientBalance: false,
    },
  ];
}

// --------------------------------------------------

/**
 * 根ごとの木の進み具合から、節の行IDと確定済みの行を、元取引の全部の木の分だけまとめる。
 * 節は木ごとに別のオブジェクトのため、まとめても重ならない。
 */
function mergedProgressOf(
  trees: readonly DistributionProgress[],
): Pick<DistributionProgress, "ledgerEntryIds" | "committedRows"> {
  return {
    ledgerEntryIds: new Map(trees.flatMap(({ ledgerEntryIds }) => [...ledgerEntryIds])),
    committedRows: new Map(trees.flatMap(({ committedRows }) => [...committedRows])),
  };
}

/**
 * 再開で計算し直した分配元が確定済みの行と食い違ったことを構造化ログへ書き、何も確定せずに`INCOMPLETE`を返す。
 * 続きの行は残すため、次の再送と日次Cronでも同じ照合で止まる。
 */
function stopOnResumeMismatch(deps: AdvanceDistributionDependencies): DistributionCompletion {
  writeFollowUpFailure(deps, "DISTRIBUTION_RESUME_MISMATCH");
  return "INCOMPLETE";
}

/**
 * 1回分の行を、ポイント増減履歴と口座へ1回のbatchで確定する。
 */
class UnitCommitter {
  constructor(
    private readonly distributions: DistributionRepository,
    private readonly origin: DistributionOrigin,
    private readonly progress: Pick<DistributionProgress, "ledgerEntryIds">,
    private readonly budget: D1CallBudget,
    private readonly committedAt: number,
    private readonly loader: DepthLoader,
  ) {}

  /**
   * 行のIDを行の順に決めて受取の節へ登録し、口座の最終値と一緒に確定する。
   * 同じbatchで、ここまでに重みを読んだ計算元の軸を記録する。
   * 口座の`version`が競合したら、読み直して1回だけ確定し直す。
   * `completes`の回では、同じbatchで続きの行を消し、冪等性の結果を完了にする。
   * 予算が足りない、競合が続く、同じ行が先に確定していた場合は、確定せずに`false`を返す。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
   */
  async commit(rows: readonly PlannedDistributionRow[], completes: boolean): Promise<boolean> {
    const entries = rows.map((row) => this.entryOf(row));
    const reflections = entries.flatMap(ledgerReflectionOf);
    const { idempotencyResultId } = this.origin;
    const completion = completes ? { idempotencyResultId } : null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.budget.remainingCalls() < (reflections.length > 0 ? COMMIT_CALLS : 1)) return false;
      const states =
        reflections.length > 0
          ? await this.distributions.findAccountStates(reflections)
          : new Map();
      const plan = planAccountChanges(states, reflections);
      // 分配の引き落としは残高で拒否しないため、金額の桁の上限を超えた場合だけになる。
      if (!plan.ok) throw new Error(`Distribution cannot be reflected: ${plan.reason}`);
      const outcome = await this.distributions.commit({
        committedAt: this.committedAt,
        entries,
        accountWrites: plan.writes,
        origin: this.origin,
        weightCriterionIds: this.loader.weightCriterionIds,
        completion,
      });
      if (outcome !== "ACCOUNT_CONFLICT") return outcome === "COMMITTED";
    }
    return false;
  }

  /**
   * 段階の1行を、ポイント増減履歴の初回行にする。
   * 行のIDを決め、受取の行なら受け取った節の行IDとして登録する。
   * 累計評価額へ反映するのは、評価が起点の受取の行だけとする。
   * 本人への行は確定の時刻で受領済みにし、本人が未確定の宛先への行は受取先キーから宛先の列を作る。
   */
  private entryOf(row: PlannedDistributionRow): NewLedgerEntry {
    const id = createPrefixedId("ledger");
    const parentLedgerEntryId = this.progress.ledgerEntryIds.get(row.distributor)!;
    if (row.child !== null) this.progress.ledgerEntryIds.set(row.child, id);
    const { originLedgerEntryId, evaluationCriterionId, affectsEvaluationTotal, evaluationMonth } =
      this.origin;
    return {
      id,
      entryType: row.entryType,
      evaluationCriterionId,
      deltaAmount: fromTicks(row.deltaTicks),
      affectsEvaluationTotal: affectsEvaluationTotal && row.entryType === "DISTRIBUTION_CREDIT",
      evaluationMonth,
      originLedgerEntryId,
      targetLedgerEntryId: id,
      parentLedgerEntryId,
      recipientKey: row.recipientKey,
      ...recipientColumnsOf(row.recipientKey, this.committedAt),
    };
  }
}

/**
 * 受取段階として数える行の数を返す。
 */
function countCredits(rows: readonly PlannedDistributionRow[]): number {
  return rows.filter(({ entryType }) => entryType === "DISTRIBUTION_CREDIT").length;
}
