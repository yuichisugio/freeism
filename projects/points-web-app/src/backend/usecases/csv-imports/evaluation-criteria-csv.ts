import { nanoid } from "nanoid";

import {
  changesCalculation,
  DEFAULT_EVALUATION_CRITERION_SETTINGS,
  type EvaluationCriterionSettings,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import { nextEffectiveAt } from "../../domain/versioning/effective-version";
import type { EvaluationCriterionDraft } from "../evaluation-criteria/create-evaluation-criterion";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type {
  EvaluationCriterionChange,
  EvaluationCriterionRepository,
} from "../ports/evaluation-criterion-repository";
import type { AuditContext } from "../ports/log-writer";
import { UsecaseError } from "../usecase-error";
import {
  type CsvChangeCommitDependencies,
  type CsvChangePlan,
  type CsvChangePreview,
  commitCsvChanges,
  managedTargetErrorsOf,
  type PlannedCsvChange,
  previewCsvChanges,
} from "./commit-csv-changes";
import { type CsvRow, csvRowFailureOf } from "./csv-import";

/**
 * 評価軸のCSVの1行の変更。
 * 作成は名前と説明を必須とし、省いた設定に作成の初期値を使う。
 * 更新は、`patch`に指定した設定だけを置き換える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export type EvaluationCriterionCsvChange =
  | { operation: "CREATE"; draft: EvaluationCriterionDraft }
  | {
      operation: "UPDATE";
      id: string;
      expectedVersion: number;
      patch: Partial<EvaluationCriterionSettings>;
    }
  | { operation: "DELETE"; id: string; expectedVersion: number };

/**
 * 確認画面に表示する、評価軸の設定。
 * 最小単位は金額の文字列とする。
 */
type EvaluationCriterionSettingsView = Omit<EvaluationCriterionSettings, "minimumUnit"> & {
  minimumUnit: string;
};

/**
 * 評価軸のCSVの、確認画面に表示する行。
 * 作成・更新は確定後の全設定、削除は対象の名前を持つ。
 * 作成の`evaluationCriterionId`・`expectedVersion`は`null`とする。
 */
export type EvaluationCriterionCsvView = {
  row: number;
  evaluationCriterionId: string | null;
  expectedVersion: number | null;
} & (
  | ({ action: "CREATE" | "UPDATE" } & EvaluationCriterionSettingsView)
  | { action: "DELETE"; name: string }
);

/**
 * 評価軸のCSVの全行を検証し、確認画面の結果を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-evaluation-criteria.worker.test.ts
 */
export async function previewEvaluationCriteriaCsv(
  { criteria }: { criteria: EvaluationCriterionRepository },
  { actorId, rows }: { actorId: string; rows: readonly CsvRow<EvaluationCriterionCsvChange>[] },
): Promise<CsvChangePreview<EvaluationCriterionCsvView>> {
  return previewCsvChanges(
    await planEvaluationCriterionRows(criteria, {
      actorId,
      rows,
      phase: "PREVIEW",
      now: Date.now(),
    }),
  );
}

/**
 * 評価軸のCSVの全行を今の条件で検証し直し、全行と冪等性の結果を1つの原子処理で確定する。
 * 作成した評価軸は、操作者を管理者にする。
 * 削除する評価軸がPoints内で参照されていれば、行を特定せずに`409 EVALUATION_CRITERION_IN_USE`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-evaluation-criteria.worker.test.ts
 */
export function commitEvaluationCriteriaCsv(
  {
    criteria,
    ...dependencies
  }: CsvChangeCommitDependencies & { criteria: EvaluationCriterionRepository },
  {
    actorId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    rows: readonly CsvRow<EvaluationCriterionCsvChange>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext;
  },
) {
  return commitCsvChanges(dependencies, {
    plan: () =>
      planEvaluationCriterionRows(criteria, { actorId, rows, phase: "COMMIT", now: request.now }),
    validationHash,
    request,
    audit: {
      ...audit,
      operation: "commitEvaluationCriteriaCsv",
      resourceType: "EVALUATION_CRITERION",
    },
  });
}

// --------------------------------------------------

/**
 * 全行の評価軸を、既存の軸の最新の設定と管理権限を1回で読んで検証し、確定する変更を計画する。
 * 同じIDの2行目以降は`CSV_DUPLICATE_TARGET`とする。
 * 同じ名前の作成の行は、同じ内容の新規行として組にする。
 * `now`は、保存の時刻とする。
 */
async function planEvaluationCriterionRows(
  criteria: EvaluationCriterionRepository,
  {
    actorId,
    rows,
    phase,
    now,
  }: {
    actorId: string;
    rows: readonly CsvRow<EvaluationCriterionCsvChange>[];
    phase: "PREVIEW" | "COMMIT";
    now: number;
  },
): Promise<CsvChangePlan<EvaluationCriterionCsvView>> {
  const targetOf = (input: EvaluationCriterionCsvChange) =>
    input.operation === "CREATE" ? null : input;
  const current = await criteria.findManyForActor(
    rows.flatMap(({ input }) => targetOf(input)?.id ?? []),
    actorId,
  );
  const errors = managedTargetErrorsOf(rows, targetOf, current, "evaluationCriterionId");
  if (errors.length > 0) throw csvRowFailureOf(errors, phase);

  const planned = rows.map(
    ({
      row,
      input,
    }): PlannedCsvChange<EvaluationCriterionCsvView> & { change: EvaluationCriterionChange } => {
      if (input.operation === "CREATE") {
        const id = nanoid();
        const settings = { ...DEFAULT_EVALUATION_CRITERION_SETTINGS, ...input.draft };
        return {
          view: {
            row,
            action: "CREATE",
            evaluationCriterionId: null,
            expectedVersion: null,
            ...viewOf(settings),
          },
          result: { row, action: "CREATE", id, version: 1 },
          duplicateKey: settings.name,
          change: { action: "CREATE", criterion: { id, settings, actorId, now } },
        };
      }
      const { id, expectedVersion } = input;
      const criterion = current.get(id)!;
      if (input.operation === "DELETE") {
        return {
          view: {
            row,
            action: "DELETE",
            evaluationCriterionId: id,
            expectedVersion,
            name: criterion.name,
          },
          result: { row, action: "DELETE", id: null, version: null },
          change: { action: "DELETE", criterion, expectedVersion, now },
        };
      }
      const settings = { ...criterion, ...input.patch };
      return {
        view: {
          row,
          action: "UPDATE",
          evaluationCriterionId: id,
          expectedVersion,
          ...viewOf(settings),
        },
        result: { row, action: "UPDATE", id, version: expectedVersion + 1 },
        change: {
          action: "UPDATE",
          update: {
            id,
            expectedVersion,
            settings,
            actorId,
            now,
            statusChanged: settings.status !== criterion.status,
            nextVersionEffectiveAt: changesCalculation(criterion, settings)
              ? nextEffectiveAt(now, criterion.latestEffectiveAt)
              : null,
          },
        },
      };
    },
  );
  return {
    rows: planned,
    commit: async (result) => {
      const outcome = await criteria.applyChanges(
        planned.map(({ change }) => change),
        result,
      );
      if (outcome === "IN_USE") throw new UsecaseError("EVALUATION_CRITERION_IN_USE");
      return outcome === "APPLIED";
    },
  };
}

/**
 * 評価軸の全設定を、確認画面に表示する設定にする。
 * 保存済みの評価軸の設定以外の項目は含めない。
 */
function viewOf(settings: EvaluationCriterionSettings): EvaluationCriterionSettingsView {
  return {
    name: settings.name,
    description: settings.description,
    relatedUrl: settings.relatedUrl,
    status: settings.status,
    isPublic: settings.isPublic,
    transferEnabled: settings.transferEnabled,
    exchangeEnabled: settings.exchangeEnabled,
    buyNowEnabled: settings.buyNowEnabled,
    autoDistributionMode: settings.autoDistributionMode,
    minimumUnit: formatAmount(settings.minimumUnit),
  };
}
