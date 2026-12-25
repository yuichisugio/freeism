import {
  confirmationOf,
  DIRECT_EVALUATION_ENTRY_LIMIT,
  type DirectEvaluationEntryView,
  type DirectEvaluationInput,
  type DirectEvaluationResultData,
  distributionRecipientOf,
  type PlannedDirectEvaluation,
  startsDistribution,
  takeCommitUnit,
} from "../../domain/direct-evaluations/direct-evaluation";
import {
  completionOf,
  createIdempotencyResult,
  type IdempotencyResult,
  progressIdempotencyResult,
  withoutFollowUp,
} from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import {
  type AccountReflection,
  type AccountRef,
  planAccountChanges,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import { recipientInputColumns } from "../../domain/recipients/recipient-input";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { DirectEvaluationRepository } from "../ports/direct-evaluation-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { AuditTarget } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type DirectEvaluationPlanningDependencies,
  type IndexedDirectEvaluationInput,
  planDirectEvaluationsOfCriterion,
  PLANNING_D1_CALLS,
  validationHashOf,
} from "./plan-direct-evaluations";

/**
 * 登録が使う依存。
 */
export interface DirectEvaluationCommitDependencies extends DirectEvaluationPlanningDependencies {
  directEvaluations: DirectEvaluationRepository;
  idempotency: IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 1回の確定の単位の、口座と自動分配の設定の読み出しとbatchの呼び出し回数。
 */
const UNIT_COMMIT_D1_CALLS = 2;

/**
 * 続きを進めた後に、結果を読み直す呼び出し回数。
 */
const RESULT_REREAD_D1_CALLS = 1;

/**
 * 確定の単位の、口座の`version`・位置・自動分配の設定の競合での試行の回数。
 */
const UNIT_COMMIT_ATTEMPTS = 2;

/**
 * 1回の確定の単位の、試し直しを含めたD1の呼び出し回数の上限。
 */
export const UNIT_COMMIT_MAX_D1_CALLS = UNIT_COMMIT_D1_CALLS * UNIT_COMMIT_ATTEMPTS;

/**
 * 確認した直接評価を、要求の順に確定の単位ごとに登録する。
 * 最初の要求では全件を計画して`validationHash`を照らし、最初の単位を確定する。
 * 自動分配の設定のある本人への正の即時受領の件の分配は、冪等な実行が次の単位より先に同じ要求の中で進め、予算の手前で止めた残りは201 `INCOMPLETE`で返す。
 * 同じキーの再送では、確定済みの件を保存した結果から取り、残りの件だけを計画し直して、保存した件の確認項目と合わせた`validationHash`を照らす。
 * 期限切れで結果がないのに同じキーの入力の行があれば`IDEMPOTENCY_KEY_REUSED`、確認の後に確認項目が変わったら`CONFIRMATION_CHANGED`とする。
 * 1件以上を確定した後の業務の条件による失敗は、確定済みの最後の件の番号を`lastCompletedEntry`に入れる。
 * 1件以上を確定した後の想定外の失敗は、構造化ログに残して確定済みの分までの結果を返す。
 * 監査には、この要求で確定した件数を記録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1direct-evaluations
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export async function createDirectEvaluations(
  deps: DirectEvaluationCommitDependencies,
  {
    actorId,
    evaluationCriterionId,
    entries,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    evaluationCriterionId: string;
    entries: readonly DirectEvaluationInput[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<DirectEvaluationResultData>> {
  const { budget } = deps.idempotency.followUps;
  const target: AuditTarget = {
    ...audit,
    operation: "createDirectEvaluation",
    resourceType: "DIRECT_EVALUATION",
  };
  const committer = new DirectEvaluationUnitCommitter<
    PlannedDirectEvaluation,
    DirectEvaluationResultData
  >(deps, {
    actorId,
    requestId: audit.requestId,
    idempotencyKey: request.scope.idempotencyKey,
    // フォームの入力の番号は、要求の`entries`での1から始まる位置とする。
    inputRowNumberOf: (entry) => entry.index + 1,
    resultOf: (current, committed, pending) =>
      formResultOf(current, committed, { ...pending, request, evaluationCriterionId }),
  });

  /**
   * 計画した件の先頭の単位を確定し、確定後の結果と残りの件を返す。
   */
  const commitNext = async (
    planned: readonly PlannedDirectEvaluation[],
    current: IdempotencyResult<DirectEvaluationResultData> | null,
  ) => {
    const committed = await committer.commitUnit(planned, current);
    return committed === null
      ? null
      : { result: committed.result, rest: planned.slice(committed.entryCount) };
  };
  // この要求で計画した、まだ確定していない件。
  let remaining: PlannedDirectEvaluation[] | null = null;

  /**
   * 指定した位置からの件を計画し、確定済みの件の確認項目と合わせて`validationHash`を照らす。
   */
  const planFrom = async (committed: readonly DirectEvaluationEntryView[]) => {
    const indexed = entries
      .slice(committed.length)
      .map((input, offset): IndexedDirectEvaluationInput => ({
        index: committed.length + offset,
        input,
      }));
    const planned = await planDirectEvaluationsOfCriterion(deps, {
      actorId,
      evaluationCriterionId,
      entries: indexed,
    });
    const confirmations = [
      ...committed.map(({ firstLedgerEntryId: _id, ...confirmation }) => confirmation),
      ...planned.map(confirmationOf),
    ];
    if ((await validationHashOf(evaluationCriterionId, confirmations)) !== validationHash) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    return planned;
  };

  /**
   * 業務の条件による拒否を、監査ログへ記録して投げ直す。
   */
  const auditRejection = (error: unknown): never => {
    if (error instanceof UsecaseError) {
      deps.logWriter.audit({ ...target, outcome: "REJECTED", code: error.code });
    }
    throw error;
  };

  try {
    return await executeIdempotently(deps.idempotency, request, {
      execute: async () => {
        try {
          if (await deps.directEvaluations.hasInputRows(actorId, request.scope.idempotencyKey)) {
            throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
          }
          const committed = await commitNext(await planFrom([]), null);
          // 同じキーの要求が先に確定したか、口座の競合が続いたため、冪等な実行に結果を読み直させる。
          if (committed === null)
            throw new Error("The first direct evaluation unit was not committed.");
          remaining = committed.rest;
          return committed.result;
        } catch (error) {
          return auditRejection(error);
        }
      },
      resumeNext: async (result) => {
        try {
          if (remaining === null) {
            if (
              budget.remainingCalls() <
              PLANNING_D1_CALLS + UNIT_COMMIT_D1_CALLS + RESULT_REREAD_D1_CALLS
            ) {
              return null;
            }
            remaining = await planFrom(result.data.entries);
          }
          if (
            remaining.length === 0 ||
            budget.remainingCalls() < UNIT_COMMIT_D1_CALLS + RESULT_REREAD_D1_CALLS
          ) {
            return null;
          }
          const committed = await commitNext(remaining, result);
          if (committed === null) return null;
          remaining = committed.rest;
          return committed.result;
        } catch (error) {
          if (error instanceof UsecaseError) {
            // 確定済みの件は要求の先頭から連続するため、その件数を確定済みの最後の件の番号とする。
            const lastCompletedEntry = result.data.entries.length;
            return auditRejection(
              new UsecaseError(error.code, { ...error.details, lastCompletedEntry }),
            );
          }
          // 確定済みの件は保つため、構造化ログに残して、確定済みの分までの結果を返す。
          deps.logWriter.write({
            level: "error",
            event: "DIRECT_EVALUATION_UNIT_FAILED",
            ...target,
            outcome: "FAILED",
            code: "INTERNAL_ERROR",
          });
          return null;
        }
      },
    });
  } finally {
    if (committer.committedCount > 0) {
      deps.logWriter.audit({
        ...target,
        outcome: "SUCCESS",
        code: "OK",
        affectedCount: committer.committedCount,
      });
    }
  }
}

// --------------------------------------------------

/**
 * フォームの確定後の冪等性の結果を作る。
 * 最初の単位では、最初の件の初回行のIDを結果IDとする。
 */
function formResultOf(
  current: IdempotencyResult<DirectEvaluationResultData> | null,
  committed: readonly CommittedDirectEvaluation<PlannedDirectEvaluation>[],
  {
    committedAt,
    request,
    evaluationCriterionId,
    ...pending
  }: {
    committedAt: number;
    followUpPending: boolean;
    inputPending: boolean;
    request: IdempotentRequest;
    evaluationCriterionId: string;
  },
): IdempotencyResult<DirectEvaluationResultData> {
  const views = committed.map(({ entry, firstLedgerEntryId }): DirectEvaluationEntryView => ({
    firstLedgerEntryId,
    ...confirmationOf(entry),
  }));
  const completion = completionOf(pending);
  if (current === null) {
    return createIdempotencyResult({
      scope: request.scope,
      requestHash: request.requestHash,
      status: 201,
      resultId: views[0]!.firstLedgerEntryId,
      data: { evaluationCriterionId, entries: views, completion },
      committedAt,
      ...pending,
    });
  }
  return progressIdempotencyResult(current, {
    data: { ...current.data, entries: [...current.data.entries, ...views], completion },
    committedAt,
    ...pending,
  });
}

/**
 * 確定した件と、その初回行のID。
 */
export interface CommittedDirectEvaluation<T extends PlannedDirectEvaluation> {
  entry: T;
  firstLedgerEntryId: string;
}

/**
 * 確定の単位の確定が使う依存。
 */
export type DirectEvaluationUnitDependencies = Pick<
  DirectEvaluationCommitDependencies,
  "directEvaluations" | "idempotency" | "clock"
>;

/**
 * 確定の単位を、初回行・口座・冪等性の結果と続きの元取引の1回のbatchで確定する。
 * 件ごとの評価軸の初回行を作り、入力の番号と確定後の結果の作り方は、フォームとCSVで差し替える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
export class DirectEvaluationUnitCommitter<T extends PlannedDirectEvaluation, TData> {
  /**
   * この要求で確定した件数。
   */
  committedCount = 0;

  constructor(
    private readonly deps: DirectEvaluationUnitDependencies,
    private readonly context: {
      actorId: string;
      requestId: string;
      idempotencyKey: string;
      inputRowNumberOf: (entry: T) => number;
      resultOf: (
        current: IdempotencyResult<TData> | null,
        committed: CommittedDirectEvaluation<T>[],
        pending: { committedAt: number; followUpPending: boolean; inputPending: boolean },
      ) => IdempotencyResult<TData>;
    },
  ) {}

  /**
   * 計画した残りの件の先頭から1回の確定の単位を取って確定し、確定後の結果と確定した件数を返す。
   * 確定の直前に、単位の候補の100件の即時受領の本人の口座と、正の即時受領の受取人の自動分配の設定の有無を1回で読む。
   * 設定のある受取人への正の即時受領の件（分配を始める件）で単位を閉じ、それ以外の件は100件までまとめる。
   * `current`が`null`なら最初の単位として結果を作り、それ以外は保存した結果へ件を書き足す。
   * 確定の時刻は、照合などの外部の呼び出しの後、batchを作る直前に取る。
   * 口座の`version`が競合したら、予算が残っていれば読み直して1回だけ確定し直す。
   * 位置が後の元取引か訂正の契機が先に確定していたら、同じく確定の時刻と行IDを取り直して1回だけ確定し直す。
   * 分配を始めない件の受取人の設定が読んだ後に有効になったら、同じく読み直して単位を切り直し、1回だけ確定し直す。
   * 同じキーの同じ件か結果が先に確定していた場合と、競合が続いた場合は、確定せずに`null`を返す。
   */
  async commitUnit(
    planned: readonly T[],
    current: IdempotencyResult<TData> | null,
  ): Promise<{ result: IdempotencyResult<TData>; entryCount: number } | null> {
    const { directEvaluations, clock, idempotency } = this.deps;
    const candidates = planned.slice(0, DIRECT_EVALUATION_ENTRY_LIMIT);
    for (let attempt = 0; attempt < UNIT_COMMIT_ATTEMPTS; attempt += 1) {
      if (attempt > 0 && idempotency.followUps.budget.remainingCalls() < UNIT_COMMIT_D1_CALLS) {
        return null;
      }
      const reflections = candidates.flatMap(reflectionOf);
      // 分配を始め得る件は即時受領の件に含まれるため、即時受領の件がなければ読まない。
      const state =
        reflections.length > 0
          ? await directEvaluations.readUnitState({
              accounts: reflections,
              recipientUserIds: [...new Set(candidates.flatMap(recipientOf))],
              at: clock(),
            })
          : { accounts: new Map(), distributingUserIds: new Set<string>() };
      const { unit, rest } = takeCommitUnit(planned, state.distributingUserIds);
      const accountPlan = planAccountChanges(state.accounts, unit.flatMap(reflectionOf));
      if (!accountPlan.ok) throw amountOutOfRangeError(unit, accountPlan);
      const starts = (entry: T) => startsDistribution(entry, state.distributingUserIds);
      const committedAt = clock();
      const ledgerEntries = unit.map((entry) => this.ledgerEntryOf(entry, committedAt));
      const followUpPending = starts(unit.at(-1)!);
      const result = this.context.resultOf(
        current,
        unit.map((entry, position) => ({ entry, firstLedgerEntryId: ledgerEntries[position]!.id })),
        { committedAt, followUpPending, inputPending: rest.length > 0 },
      );
      const outcome = await directEvaluations.commitUnit({
        committedAt,
        entries: ledgerEntries,
        accountWrites: accountPlan.writes,
        originLedgerEntryIds: followUpPending ? [ledgerEntries.at(-1)!.id] : [],
        undistributedRecipientUserIds: [
          ...new Set(unit.filter((entry) => !starts(entry)).flatMap(recipientOf)),
        ],
        result,
        start: current === null,
      });
      if (outcome === "DUPLICATE_INPUT") return null;
      if (outcome === "COMMITTED" || outcome === "COMMITTED_WITHOUT_FOLLOW_UP") {
        this.committedCount += unit.length;
        return {
          result: outcome === "COMMITTED" ? result : withoutFollowUp(result),
          entryCount: unit.length,
        };
      }
    }
    return null;
  }

  /**
   * 計画した件を、元取引の初回行にする。
   * 入力した宛先・照合の結果と照合日時・入力の番号を持ち、即時受領なら確定の時刻で本人へ帰属させる。
   * 照合で人物が見つからなかった件は、照合で特定した接続先とユーザーIDを持たない。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
   */
  private ledgerEntryOf(entry: T, committedAt: number): NewLedgerEntry {
    const id = createPrefixedId("ledger");
    const { actorId, requestId, idempotencyKey, inputRowNumberOf } = this.context;
    const { resolution, receipt } = entry;
    return {
      id,
      entryType: "DIRECT_EVALUATION",
      evaluationCriterionId: entry.evaluationCriterionId,
      deltaAmount: entry.amount,
      affectsEvaluationTotal: true,
      evaluationMonth: entry.evaluationMonth,
      ...(entry.evaluationAt === null ? {} : { evaluationAt: entry.evaluationAt }),
      originLedgerEntryId: id,
      targetLedgerEntryId: id,
      recipientKey: entry.recipientKey,
      ...recipientInputColumns(entry.recipient),
      resolutionResult: resolution.result,
      ...(resolution.result === "MATCHED"
        ? {
            resolvedAccountsOrigin: resolution.accountsOrigin,
            resolvedAccountsUserId: resolution.accountsUserId,
          }
        : {}),
      resolvedAt: entry.resolvedAt,
      ...(receipt.status === "RECEIVED" ? { userId: receipt.userId, receivedAt: committedAt } : {}),
      actorUserId: actorId,
      requestId,
      idempotencyKey,
      inputRowNumber: inputRowNumberOf(entry),
      ...(entry.memo === null ? {} : { memo: entry.memo }),
    };
  }
}

/**
 * 件が正の即時受領なら、分配を始め得る受取人のIDを1件の配列で返す。
 */
function recipientOf(entry: PlannedDirectEvaluation): string[] {
  const recipientUserId = distributionRecipientOf(entry);
  return recipientUserId === null ? [] : [recipientUserId];
}

/**
 * 即時受領の件を、本人の口座へ反映する増減にする。
 * 直接評価は残高で拒否せず、増減0の件は口座を変えないため反映しない。
 */
function reflectionOf(entry: PlannedDirectEvaluation): AccountReflection[] {
  if (entry.receipt.status !== "RECEIVED" || entry.amount.isZero()) return [];
  return [
    {
      userId: entry.receipt.userId,
      evaluationCriterionId: entry.evaluationCriterionId,
      deltaAmount: entry.amount,
      affectsEvaluationTotal: true,
      requiresSufficientBalance: false,
    },
  ];
}

/**
 * 口座の最終値が金額の桁の上限を超える件の、額の入力エラーを作る。
 */
function amountOutOfRangeError(
  unit: readonly PlannedDirectEvaluation[],
  { userId, evaluationCriterionId }: AccountRef,
): UsecaseError {
  const entry = unit.find(
    ({ receipt, ...planned }) =>
      receipt.status === "RECEIVED" &&
      receipt.userId === userId &&
      planned.evaluationCriterionId === evaluationCriterionId,
  )!;
  return new UsecaseError("VALIDATION_FAILED", {
    errors: [
      {
        field: `entries.${entry.index}.amount`,
        code: "AMOUNT_OUT_OF_RANGE",
        message: "The balance exceeds the amount limit.",
      },
    ],
  });
}
