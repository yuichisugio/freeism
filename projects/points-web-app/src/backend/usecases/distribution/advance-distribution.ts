import type {
  DistributorSetting,
  EvaluationWeights,
} from "../../domain/distribution/calculate-distribution";
import {
  type DistributionProgress,
  matchesCommittedRows,
  type PlannedDistributionRow,
  rebuildDistributionProgress,
  takeCommitUnit,
  uncommittedRowsOf,
} from "../../domain/distribution/commit-units";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "../../domain/distribution/distribution-limits";
import {
  type DistributionDepthContext,
  type DistributionDepthRequest,
  type DistributionNode,
  resumedDistributorOf,
  traverseDistributionTree,
} from "../../domain/distribution/distribution-tree";
import {
  parseRecipientKey,
  recipientColumnsOf,
  recipientKeyOf,
} from "../../domain/distribution/recipient-key";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { fromTicks } from "../../domain/money/amount-ticks";
import {
  expandRegisteredPointPackages,
  type PointPackageVersionSource,
} from "../../domain/point-packages/point-package-expansion";
import { type AccountReflection, planAccountChanges } from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type {
  DistributionOrigin,
  DistributionRepository,
  RegisteredDistributorSetting,
} from "../ports/distribution-repository";
import type { LogEntry, LogWriter } from "../ports/log-writer";
import { PointPackageVersionCache } from "./point-package-version-cache";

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
 * 1つの深さの本人設定の読み出しの呼び出し回数。
 */
const SETTINGS_READ_CALLS = 1;

/**
 * まだ読んでいないパッケージの、1つの階層のバージョンか構成の読み出しの呼び出し回数。
 * 階層の数は読むまで分からないため、深さの読み出しの前ではなく、1回読むごとに予算を確かめる。
 */
const PACKAGE_READ_CALLS = 1;

/**
 * まだ読んでいない計算元の軸の、重み・利用状態・待機の読み出し（1回のbatch）の呼び出し回数。
 */
const CRITERION_READ_CALLS = 1;

/**
 * 1回の確定（口座の読み出しとbatch）の呼び出し回数。
 */
const COMMIT_CALLS = 2;

/**
 * 元取引の分配・再分配を、確定済みの行の続きから、1回のWorkerの実行の予算の中で進める。
 * 元取引の基準時刻の設定で木を組み直し、受取段階が1回の上限に満ちるごとに1回のbatchで確定する。
 * 全段階を確定した回では、同じbatchで続きの行を消し、冪等性の結果を完了にする。
 * D1の呼び出しが予算に届きそうなとき、位置が前の未完了の元取引を待つとき、確定に失敗したときは、確定済みの回までで`INCOMPLETE`を返す。
 * 再開では、確定済みの行を持つ最後の分配元を、その実行で読んだ設定と重みで計算し直す。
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
  const { mode, unitTicks } = origin;
  const progress = rebuildDistributionProgress(origin.root, origin.committedRows);
  const loader = new DepthLoader(deps, origin, budget);
  const committer = new UnitCommitter(
    deps.distributions,
    origin,
    progress,
    budget,
    Math.max(now, origin.referenceAt),
  );

  // 再開では、最初の段階が、確定済みの行を持つ最後の分配元を計算し直した段階になる。
  let resumed = resumedDistributorOf(progress);
  let pending: PlannedDistributionRow[][] = [];
  let pendingCredits = 0;
  for await (const stage of traverseDistributionTree(progress, { mode, unitTicks }, (request) =>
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

// --------------------------------------------------

/**
 * 再開で計算し直した分配元が確定済みの行と食い違ったことを構造化ログへ書き、何も確定せずに`INCOMPLETE`を返す。
 * 続きの行は残すため、次の再送と日次Cronでも同じ照合で止まる。
 */
function stopOnResumeMismatch(deps: AdvanceDistributionDependencies): DistributionCompletion {
  writeFollowUpFailure(deps, "DISTRIBUTION_RESUME_MISMATCH");
  return "INCOMPLETE";
}

/**
 * 1つの元取引の深さごとに、元取引の基準時刻の本人設定と、元取引の位置での計算元の軸の重みを読む。
 * パッケージのバージョンと構成、計算元の軸の重みと利用状態は、1回の実行の中で読んだものを全段階で使い回す。
 * 実行ごとに読み直すため、再開までの間に位置が前の行や設定が確定すると、前の実行と変わり得る。
 */
class DepthLoader {
  /**
   * 予算か待機で、途中の深さで止めたか。
   */
  stopped = false;

  readonly #packages: PointPackageVersionCache;

  /**
   * 読んだ計算元の軸ごとの重み。
   * 基準時刻で停止中の軸は`null`とする。
   */
  readonly #criterionWeights = new Map<string, ReadonlyMap<string, bigint> | null>();

  constructor(
    private readonly deps: AdvanceDistributionDependencies,
    private readonly origin: DistributionOrigin,
    private readonly budget: D1CallBudget,
  ) {
    this.#packages = new PointPackageVersionCache(budgetedSourceOf(deps.pointPackages, budget));
  }

  /**
   * 深さの分配元の設定と重みを読む。
   * 予算に届きそうなとき（パッケージの階層を1回読むごとにも確かめる）、または位置が前の未完了の元取引が計算元の軸を配っているときは、止めて`null`を返す。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
   */
  async load({
    distributors,
    receipts,
  }: DistributionDepthRequest): Promise<DistributionDepthContext | null> {
    if (this.budget.remainingCalls() < SETTINGS_READ_CALLS + CRITERION_READ_CALLS + COMMIT_CALLS) {
      return this.stop();
    }
    const settings = await this.deps.distributions.listDistributorSettings(
      distributors.map(userIdOf),
      this.origin.referenceAt,
    );
    let expanded: Map<string, DistributorSetting>;
    try {
      expanded = await this.expand(settings);
    } catch (error) {
      if (error instanceof PackageReadBudgetExhausted) return this.stop();
      throw error;
    }
    const unreadCriterionIds = [
      ...new Set(
        [...expanded.values()].flatMap(({ criterionWeights }) =>
          criterionWeights.map(({ evaluationCriterionId }) => evaluationCriterionId),
        ),
      ),
    ].filter((id) => !this.#criterionWeights.has(id));
    if (unreadCriterionIds.length > 0) {
      if (this.budget.remainingCalls() < CRITERION_READ_CALLS + COMMIT_CALLS) return this.stop();
      const snapshot = await this.deps.distributions.findCriterionWeights(
        this.origin,
        unreadCriterionIds,
      );
      if (snapshot.waitingCriterionIds.length > 0) return this.stop();
      for (const id of unreadCriterionIds) {
        this.#criterionWeights.set(id, snapshot.weights.get(id) ?? null);
      }
    }
    return {
      distributorSettings: this.withoutInactiveCriteria(expanded),
      evaluationWeights: this.weightsWith(receipts),
    };
  }

  /**
   * 止めたことを覚えて、深さの読み出しの結果を`null`にする。
   */
  private stop(): null {
    this.stopped = true;
    return null;
  }

  /**
   * 本人設定の登録パッケージを、基準時刻のバージョンで展開する。
   * 先に全分配元の登録をまとめて1回展開し、この深さで辿るパッケージのバージョンと構成を読んでおく。
   * 構成行が上限を超えた分配元は、計算元がない場合と同じく分配を始めないため、結果に含めない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
   */
  private async expand(
    settings: ReadonlyMap<string, RegisteredDistributorSetting>,
  ): Promise<Map<string, DistributorSetting>> {
    const options = { referenceAt: this.origin.referenceAt, excludesInactivePackages: true };
    const pointPackageIds = new Set(
      [...settings.values()].flatMap(({ targets }) =>
        targets.map((target) => target.pointPackageId),
      ),
    );
    await expandRegisteredPointPackages(
      this.#packages,
      [...pointPackageIds].map((pointPackageId) => ({ pointPackageId, weight: 1 })),
      options,
    );
    const expanded = new Map<string, DistributorSetting>();
    for (const [userId, { targets, ...setting }] of settings) {
      const expansion = await expandRegisteredPointPackages(this.#packages, targets, options);
      if (!expansion.ok) continue;
      expanded.set(recipientKeyOf({ type: "USER", userId }), {
        ...setting,
        criterionWeights: expansion.weights.map(({ evaluationCriterionId, weight }) => ({
          evaluationCriterionId,
          weight: BigInt(weight),
        })),
      });
    }
    return expanded;
  }

  /**
   * 基準時刻で停止中の計算元の軸を、全経路から除く。
   * 計算元の軸が残らない分配元は、分配を始めないため含めない。
   */
  private withoutInactiveCriteria(
    expanded: ReadonlyMap<string, DistributorSetting>,
  ): Map<string, DistributorSetting> {
    const settings = new Map<string, DistributorSetting>();
    for (const [recipientKey, setting] of expanded) {
      const criterionWeights = setting.criterionWeights.filter(
        ({ evaluationCriterionId }) => this.#criterionWeights.get(evaluationCriterionId) != null,
      );
      if (criterionWeights.length > 0) settings.set(recipientKey, { ...setting, criterionWeights });
    }
    return settings;
  }

  /**
   * 読んだ重みに、この元取引のこの深さまでの受取を足す。
   * 評価が起点なら、受取額を配るポイントの軸の重みへ受取先ごとに足し、譲渡が起点なら足さない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
   */
  private weightsWith(receipts: readonly DistributionNode[]): EvaluationWeights {
    const weights = new Map<string, ReadonlyMap<string, bigint>>();
    for (const [id, criterionWeights] of this.#criterionWeights) {
      if (criterionWeights !== null) weights.set(id, criterionWeights);
    }
    const { evaluationCriterionId, affectsEvaluationTotal } = this.origin;
    const distributed = weights.get(evaluationCriterionId);
    if (!affectsEvaluationTotal || distributed === undefined) return weights;
    const withReceipts = new Map(distributed);
    for (const { recipientKey, receivedTicks } of receipts) {
      withReceipts.set(recipientKey, (withReceipts.get(recipientKey) ?? 0n) + receivedTicks);
    }
    weights.set(evaluationCriterionId, withReceipts);
    return weights;
  }
}

/**
 * 1回分の行を、ポイント増減履歴と口座へ1回のbatchで確定する。
 */
class UnitCommitter {
  constructor(
    private readonly distributions: DistributionRepository,
    private readonly origin: DistributionOrigin,
    private readonly progress: DistributionProgress,
    private readonly budget: D1CallBudget,
    private readonly committedAt: number,
  ) {}

  /**
   * 行のIDを行の順に決めて受取の節へ登録し、口座の最終値と一緒に確定する。
   * 口座の`version`が競合したら、読み直して1回だけ確定し直す。
   * `completes`の回では、同じbatchで続きの行を消し、冪等性の結果を完了にする。
   * 予算が足りない、競合が続く、同じ行が先に確定していた場合は、確定せずに`false`を返す。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
   */
  async commit(rows: readonly PlannedDistributionRow[], completes: boolean): Promise<boolean> {
    const entries = rows.map((row) => this.entryOf(row));
    const reflections = entries.flatMap(reflectionOf);
    const { originLedgerEntryId, idempotencyResultId } = this.origin;
    const completion = completes ? { originLedgerEntryId, idempotencyResultId } : null;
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
 * パッケージを読む前に、予算が足りずに止めたことを表す。
 */
class PackageReadBudgetExhausted extends Error {}

/**
 * 子パッケージのバージョンと構成の読み出し先を、1回読むごとに予算を確かめる読み出し先にする。
 * 読んだ後に計算元の軸の読み出しと確定ができなくなるなら、読まずに`PackageReadBudgetExhausted`を投げる。
 */
function budgetedSourceOf(
  source: PointPackageVersionSource,
  budget: D1CallBudget,
): PointPackageVersionSource {
  const ensureBudget = () => {
    if (budget.remainingCalls() < PACKAGE_READ_CALLS + CRITERION_READ_CALLS + COMMIT_CALLS) {
      throw new PackageReadBudgetExhausted();
    }
  };
  return {
    listEffectiveVersions(pointPackageIds, referenceAt) {
      ensureBudget();
      return source.listEffectiveVersions(pointPackageIds, referenceAt);
    },
    listComponents(versionIds, limit) {
      ensureBudget();
      return source.listComponents(versionIds, limit);
    },
  };
}

/**
 * 本人への行を、口座へ反映する増減にする。
 * 分配の引き落としは残高で拒否せず、増減0の行は口座を変えないため反映しない。
 */
function reflectionOf(entry: NewLedgerEntry): AccountReflection[] {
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

/**
 * 受取段階として数える行の数を返す。
 */
function countCredits(rows: readonly PlannedDistributionRow[]): number {
  return rows.filter(({ entryType }) => entryType === "DISTRIBUTION_CREDIT").length;
}

/**
 * 再分配する節（本人）のユーザーIDを返す。
 */
function userIdOf({ recipientKey }: DistributionNode): string {
  const recipient = parseRecipientKey(recipientKey);
  // 走査は本人の節だけを分配元にする。
  if (recipient.type !== "USER") throw new Error("Only users redistribute.");
  return recipient.userId;
}
