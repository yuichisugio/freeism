import {
  completionOf,
  createIdempotencyResult,
  type IdempotencyCompletion,
  type IdempotencyResult,
  progressIdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { formatAmount } from "../../domain/money/amount";
import type { MonthlyEvaluationMode } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { validationHashOfMonths } from "../../domain/substitution/monthly-confirmation-hash";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { MonthlyEvaluationSettingRepository } from "../ports/monthly-evaluation-setting-repository";
import type { AuditTarget } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type IndexedMonthlyEvaluationSettingItem,
  type MonthlyEvaluationSettingInput,
  type MonthlyEvaluationSettingPlanningDependencies,
  type PlannedMonthlyEvaluationSetting,
  PLANNING_D1_CALLS,
  planMonthlyEvaluationSettings,
} from "./plan-monthly-evaluation-settings";

/**
 * 確定が使う依存。
 */
export interface MonthlyEvaluationSettingCommitDependencies extends MonthlyEvaluationSettingPlanningDependencies {
  monthlySettings: Pick<
    MonthlyEvaluationSettingRepository,
    "findStates" | "findSnapshot" | "findMonthResults" | "commitMonth"
  >;
  idempotency: IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 確定した1か月の設定。
 * `sourceEvaluationCriterionId`は、要求で送った代用元のIDとし、省略した場合は`null`とする。
 */
export interface MonthlyEvaluationSettingView {
  evaluationCriterionId: string;
  evaluationMonth: string;
  evaluationMode: MonthlyEvaluationMode;
  sourceEvaluationCriterionId: string | null;
  coefficient: string | null;
  version: number;
}

/**
 * 再送に返す確定の結果の本文。
 * `settings`は、この`Idempotency-Key`で確定した月を古い順に持つ。
 */
export interface MonthlyEvaluationSettingResultData {
  settings: MonthlyEvaluationSettingView[];
  completion: IdempotencyCompletion;
}

/**
 * 1か月の本体のbatchと、結果の読み直しの呼び出し回数。
 */
export const MONTH_COMMIT_D1_CALLS = 1;
const RESULT_REREAD_D1_CALLS = 1;

/**
 * 1か月の本体の、位置の逆転での試行の回数。
 */
export const MONTH_COMMIT_ATTEMPTS = 2;

/**
 * 月別設定の各月を、古い順に1か月ずつ確定する。
 * 最初の要求では全部の月を計画して`validationHash`を照らし、最初の月の本体（設定・バージョン・契機）と結果を確定する。
 * 次の月の本体は、前の月の契機と後続の分配が終わってから、冪等な実行が同じ要求か再送の中で確定する。
 * 次の月は確定の直前に計画し直し、その月の検証値が要求の開始時の値と違えば`CONFIRMATION_CHANGED`とする。
 * 再送では、確定済みの月の`expectedVersion`を見ず、確定済みの月は保存した検証値、残りの月は計画し直した検証値で`validationHash`を照らす。
 * 期限切れで結果がないのに同じキーのバージョンがあれば`IDEMPOTENCY_KEY_REUSED`とする。
 * 2か月目以降の業務の条件による失敗は、確定済みの最後の月を`lastCompletedMonth`に入れる。
 * 新しい設定を作る月があれば201、なければ200とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export async function updateMonthlyEvaluationSettings(
  deps: MonthlyEvaluationSettingCommitDependencies,
  {
    actorId,
    evaluationCriterionId,
    items,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    evaluationCriterionId: string;
    items: readonly MonthlyEvaluationSettingInput[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<MonthlyEvaluationSettingResultData>> {
  const { budget } = deps.idempotency.followUps;
  const target: AuditTarget = {
    ...audit,
    operation: "updateMonthlyEvaluationSettings",
    resourceType: "MONTHLY_EVALUATION_SETTING",
  };
  const sorted = items
    .map((item, index): IndexedMonthlyEvaluationSettingItem<MonthlyEvaluationSettingInput> => ({
      index,
      item,
    }))
    .toSorted((left, right) => (left.item.evaluationMonth < right.item.evaluationMonth ? -1 : 1));
  const committer = new MonthCommitter(deps, {
    actorId,
    evaluationCriterionId,
    requestId: audit.requestId,
    request,
    items,
    status: items.some(({ expectedVersion }) => expectedVersion === null) ? 201 : 200,
  });
  // この要求で照らした、月ごとの検証値。
  let expectedHashes: Map<string, string> | null = null;

  /**
   * 月ごとの検証値を古い月の順に並べて`validationHash`を照らし、照らした値を覚える。
   */
  const verifyHashes = async (hashOf: (evaluationMonth: string) => string) => {
    const hashes = sorted.map(({ item }) => hashOf(item.evaluationMonth));
    if ((await validationHashOfMonths(hashes)) !== validationHash) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    expectedHashes = new Map(
      sorted.map(({ item }, position) => [item.evaluationMonth, hashes[position]!]),
    );
  };

  /**
   * 月を計画する。
   */
  const plan = (
    remaining: readonly IndexedMonthlyEvaluationSettingItem<MonthlyEvaluationSettingInput>[],
  ) =>
    planMonthlyEvaluationSettings(deps, {
      actorId,
      evaluationCriterionId,
      items: remaining,
      idempotencyKey: request.scope.idempotencyKey,
    });

  /**
   * 業務の条件による拒否を、監査ログへ記録して投げ直す。
   */
  const auditRejection = (error: unknown): never => {
    if (error instanceof UsecaseError) {
      deps.logWriter.audit({ ...target, outcome: "REJECTED", code: error.code });
    }
    throw error;
  };

  /**
   * 残りの月のうち最も古い月を計画し、検証値を照らして返す。
   * 再送で検証値をまだ照らしていなければ、残りの全部の月を計画し、確定済みの月の保存した検証値と合わせて照らす。
   */
  const planNext = async (
    remaining: readonly IndexedMonthlyEvaluationSettingItem<MonthlyEvaluationSettingInput>[],
  ): Promise<PlannedMonthlyEvaluationSetting> => {
    if (expectedHashes === null) {
      const { months, requestVersions } = await plan(remaining);
      const hashes = new Map([
        ...requestVersions
          .filter((version) => version.evaluationCriterionId === evaluationCriterionId)
          .map((version) => [version.evaluationMonth, version.confirmationHash] as const),
        ...months.map((month) => [month.item.evaluationMonth, month.confirmationHash] as const),
      ]);
      await verifyHashes((evaluationMonth) => hashes.get(evaluationMonth)!);
      return months[0]!;
    }
    const [next] = (await plan(remaining.slice(0, 1))).months;
    if (next!.confirmationHash !== expectedHashes.get(next!.item.evaluationMonth)) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    return next!;
  };

  try {
    return await executeIdempotently(deps.idempotency, request, {
      execute: async () => {
        try {
          const { months, requestVersions } = await plan(sorted);
          if (requestVersions.length > 0) throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
          const hashes = new Map(
            months.map((month) => [month.item.evaluationMonth, month.confirmationHash]),
          );
          await verifyHashes((evaluationMonth) => hashes.get(evaluationMonth)!);
          const result = await committer.commit(months[0]!, null, months.length > 1);
          // 同じキーの要求が先に確定したため、冪等な実行に結果を読み直させる。
          if (result === null)
            throw new Error("The first monthly evaluation setting was not committed.");
          return result;
        } catch (error) {
          return auditRejection(error);
        }
      },
      resumeNext: async (result) => {
        const committedMonths = new Set(
          result.data.settings.map(({ evaluationMonth }) => evaluationMonth),
        );
        const remaining = sorted.filter(({ item }) => !committedMonths.has(item.evaluationMonth));
        if (
          remaining.length === 0 ||
          budget.remainingCalls() <
            PLANNING_D1_CALLS + MONTH_COMMIT_D1_CALLS + RESULT_REREAD_D1_CALLS
        ) {
          return null;
        }
        try {
          return await committer.commit(await planNext(remaining), result, remaining.length > 1);
        } catch (error) {
          if (error instanceof UsecaseError) {
            // 確定済みの月は保つため、前の月までの契機と分配を終えた最後の月を返す。
            const lastCompletedMonth = result.data.settings.at(-1)!.evaluationMonth;
            return auditRejection(
              new UsecaseError(error.code, { ...error.details, lastCompletedMonth }),
            );
          }
          deps.logWriter.write({
            level: "error",
            event: "MONTHLY_EVALUATION_SETTING_MONTH_FAILED",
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

/**
 * 確定の結果を、応答の本文にする。
 * `lastCompletedMonth`は、契機と後続の分配まで確定した最後の月とする。
 * 月は前の月のサーバー側の処理を終えてから確定するため、続きが残る間は最後に確定した月の1つ前の月とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 */
export function monthlyEvaluationSettingResponseOf({
  data,
  followUpPending,
}: IdempotencyResult<MonthlyEvaluationSettingResultData>) {
  const months = data.settings.map(({ evaluationMonth }) => evaluationMonth);
  return {
    ...data,
    lastCompletedMonth: (followUpPending ? months.at(-2) : months.at(-1)) ?? null,
  };
}

// --------------------------------------------------

/**
 * 1か月の本体を、設定・バージョン・契機・冪等性の結果の1回のbatchで確定する。
 */
class MonthCommitter {
  /**
   * この要求で確定した月の数。
   */
  committedCount = 0;

  constructor(
    private readonly deps: MonthlyEvaluationSettingCommitDependencies,
    private readonly context: {
      actorId: string;
      evaluationCriterionId: string;
      requestId: string;
      request: IdempotentRequest;
      items: readonly MonthlyEvaluationSettingInput[];
      status: 200 | 201;
    },
  ) {}

  /**
   * 計画した月の本体を確定し、確定後の結果を返す。
   * 応答の代用元は、操作者が見られない非公開の代用元のこともあるため、補った代用元ではなく要求で送った値にする。
   * `current`が`null`なら最初の月として結果を作り、それ以外は保存した結果へ月を書き足す。
   * 同じキーのバージョンか結果が先に確定していた場合と、逆転が続いた場合は、確定せずに`null`を返す。
   */
  async commit(
    planned: PlannedMonthlyEvaluationSetting,
    current: IdempotencyResult<MonthlyEvaluationSettingResultData> | null,
    inputPending: boolean,
  ): Promise<IdempotencyResult<MonthlyEvaluationSettingResultData> | null> {
    const { actorId, evaluationCriterionId, requestId, request, items } = this.context;
    const { index, item } = planned;
    const requested = items[index]!;
    const value = settingValueOf(item);
    const view: MonthlyEvaluationSettingView = {
      evaluationCriterionId,
      evaluationMonth: item.evaluationMonth,
      ...value,
      sourceEvaluationCriterionId:
        requested.evaluationMode === "SUBSTITUTION"
          ? (requested.sourceEvaluationCriterionId ?? null)
          : null,
      coefficient: value.coefficient === null ? null : formatAmount(value.coefficient),
      version: (item.expectedVersion ?? 0) + 1,
    };
    const outcome = await commitPlannedMonth(this.deps, {
      actorId,
      requestId,
      request,
      planned,
      csvRowNumber: null,
      start: current === null,
      resultOf: (committedAt, pending) => {
        const data = {
          settings: [...(current?.data.settings ?? []), view],
          completion: completionOf(pending),
        };
        return current === null
          ? createIdempotencyResult({
              scope: request.scope,
              requestHash: request.requestHash,
              status: this.context.status,
              resultId: null,
              data,
              committedAt,
              ...pending,
            })
          : progressIdempotencyResult(current, { data, committedAt, ...pending });
      },
      inputPending,
    });
    if (outcome === "VERSION_CONFLICT" || outcome === "MONTHLY_EVALUATION_IN_PROGRESS") {
      throw new UsecaseError(outcome, { evaluationMonths: [item.evaluationMonth] });
    }
    if (outcome !== null) this.committedCount += 1;
    return outcome;
  }
}

/**
 * 計画した1か月の本体（設定・バージョン・契機）と冪等性の結果を、1回のbatchで確定する。
 * `resultOf`は、確定の時刻と残りの有無から、確定後の冪等性の結果を作る。
 * バージョンの適用開始時刻は、確定の直前に取った時刻と、直前のバージョンより1ミリ秒後のうち遅い方とする。
 * 契機の位置より後の元取引か契機が先に確定していたら、時刻とIDを取り直して1回だけ確定し直す。
 * 設定の`version`の競合と、その月の未完了の契機は、そのコードを返す。
 * 同じキーのバージョンか結果が先に確定していた場合と、逆転が続いた場合は、確定せずに`null`を返す。
 * フォームとCSVの確定が使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export async function commitPlannedMonth<TData>(
  {
    monthlySettings,
    clock,
    idempotency,
  }: {
    monthlySettings: Pick<MonthlyEvaluationSettingRepository, "commitMonth">;
    clock: () => number;
    idempotency: IdempotencyDependencies;
  },
  {
    actorId,
    requestId,
    request,
    planned: { criterion, item, latestVersion, needsTrigger, confirmationHash },
    csvRowNumber,
    start,
    resultOf,
    inputPending,
  }: {
    actorId: string;
    requestId: string;
    request: IdempotentRequest;
    planned: PlannedMonthlyEvaluationSetting;
    csvRowNumber: number | null;
    start: boolean;
    resultOf: (
      committedAt: number,
      pending: { followUpPending: boolean; inputPending: boolean },
    ) => IdempotencyResult<TData>;
    inputPending: boolean;
  },
): Promise<
  IdempotencyResult<TData> | "VERSION_CONFLICT" | "MONTHLY_EVALUATION_IN_PROGRESS" | null
> {
  for (let attempt = 0; attempt < MONTH_COMMIT_ATTEMPTS; attempt += 1) {
    if (attempt > 0 && idempotency.followUps.budget.remainingCalls() < MONTH_COMMIT_D1_CALLS) {
      return null;
    }
    const committedAt = clock();
    const result = resultOf(committedAt, { followUpPending: needsTrigger, inputPending });
    const outcome = await monthlySettings.commitMonth({
      evaluationCriterionId: criterion.id,
      evaluationMonth: item.evaluationMonth,
      expectedVersion: item.expectedVersion,
      version: {
        id: createPrefixedId("mesver"),
        ...settingValueOf(item),
        actorUserId: actorId,
        requestId,
        idempotencyKey: request.scope.idempotencyKey,
        csvRowNumber,
        effectiveAt: Math.max(committedAt, (latestVersion?.effectiveAt ?? -1) + 1),
        confirmationHash,
      },
      triggerId: needsTrigger ? createPrefixedId("ctrg") : null,
      committedAt,
      result,
      start,
    });
    switch (outcome) {
      case "COMMITTED":
        return result;
      case "VERSION_CONFLICT":
        return "VERSION_CONFLICT";
      case "IN_PROGRESS":
        return "MONTHLY_EVALUATION_IN_PROGRESS";
      case "DUPLICATE":
        return null;
      case "POSITION_INVERTED":
        continue;
    }
  }
  return null;
}

/**
 * 計画した1か月の、保存する方式・代用元・係数を返す。
 */
function settingValueOf(item: PlannedMonthlyEvaluationSetting["item"]) {
  return item.evaluationMode === "SUBSTITUTION"
    ? {
        evaluationMode: item.evaluationMode,
        sourceEvaluationCriterionId: item.sourceEvaluationCriterionId,
        coefficient: item.coefficient,
      }
    : {
        evaluationMode: item.evaluationMode,
        sourceEvaluationCriterionId: null,
        coefficient: null,
      };
}
