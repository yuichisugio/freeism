import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { LogWriter } from "../ports/log-writer";
import { type AuditTarget, runAudited } from "../run-audited";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import {
  type CsvCommitData,
  type CsvRow,
  type CsvRowResult,
  csvCommitResultOf,
  type DuplicateGroup,
  duplicateGroupsOf,
  rowErrorOf,
  rowHash,
  validationHashOf,
} from "./csv-import";

/**
 * 評価軸・パッケージ・交換倍率のCSVの、行の変更の種類。
 */
export type CsvChangeAction = "CREATE" | "UPDATE" | "DELETE";

/**
 * 確認画面に表示する行の確認項目に共通の項目。
 * 確認項目の全体を、行の確認値に使う。
 */
export interface CsvChangeView {
  row: number;
  action: CsvChangeAction;
}

/**
 * 確定した行の結果。
 * 削除の行と、IDを持たない対象（交換倍率）の`id`は`null`、削除の行の`version`は`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
export interface CsvChangeResult extends CsvRowResult {
  action: CsvChangeAction;
  id: string | null;
  version: number | null;
}

/**
 * 計画した1行。
 * `duplicateKey`は、同じ内容の新規行とみなす行に付ける鍵とする。
 */
export interface PlannedCsvChange<TView extends CsvChangeView> {
  view: TView;
  result: CsvChangeResult;
  duplicateKey?: string;
}

/**
 * 全行を検証して計画した変更。
 * `commit`は、全行の変更と冪等性の結果を1つの原子処理で確定する。
 * 確定の時点の`version`が計画と違えば、何も保存せずに`false`を返す。
 */
export interface CsvChangePlan<TView extends CsvChangeView> {
  rows: PlannedCsvChange<TView>[];
  commit: (result: IdempotencyResult<CsvCommitData<CsvChangeResult>>) => Promise<boolean>;
}

/**
 * 作成・更新・削除の件数。
 */
export interface CsvChangeSummary {
  createCount: number;
  updateCount: number;
  deleteCount: number;
}

/**
 * 検証の応答の`data`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export interface CsvChangePreview<TView extends CsvChangeView> {
  rowCount: number;
  rows: TView[];
  summary: CsvChangeSummary;
  duplicateGroups: DuplicateGroup[];
  validationHash: string;
}

/**
 * 計画した全行から、確認画面の結果と`validationHash`を作る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
export async function previewCsvChanges<TView extends CsvChangeView>({
  rows,
}: CsvChangePlan<TView>): Promise<CsvChangePreview<TView>> {
  const views = rows.map(({ view }) => view);
  const countOf = (action: CsvChangeAction) =>
    views.filter((view) => view.action === action).length;
  return {
    rowCount: rows.length,
    rows: views,
    summary: {
      createCount: countOf("CREATE"),
      updateCount: countOf("UPDATE"),
      deleteCount: countOf("DELETE"),
    },
    duplicateGroups: duplicateGroupsOf(
      rows.flatMap(({ view, duplicateKey }) =>
        duplicateKey === undefined ? [] : [{ row: view.row, key: duplicateKey, amount: null }],
      ),
    ),
    validationHash: await validationHashOf(await rowHashesOf(rows)),
  };
}

/**
 * 一括で確定するCSVの確定が使う依存。
 */
export interface CsvChangeCommitDependencies {
  idempotency: IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 計画の試行の上限。
 * 確定の時点で`version`が競合した場合は、1回だけ計画し直す。
 */
const PLAN_ATTEMPTS = 2;

/**
 * 全行を今の条件で計画し直し、`validationHash`を照らしてから、全行と冪等性の結果を1つの原子処理で確定する。
 * 確定の時点で`version`が競合した場合は1回だけ計画し直し、計画で見つかった行は行を特定した誤りとする。
 * 計画し直しても競合が続けば、行を特定しない`409 VERSION_CONFLICT`とする。
 * 同じ`Idempotency-Key`の再送には、保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#条件変更と再送
 */
export async function commitCsvChanges<TView extends CsvChangeView>(
  { idempotency, logWriter }: CsvChangeCommitDependencies,
  {
    plan,
    validationHash,
    request,
    audit,
  }: {
    plan: () => Promise<CsvChangePlan<TView>>;
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditTarget;
  },
): Promise<IdempotencyResult<CsvCommitData<CsvChangeResult>>> {
  return executeIdempotently(idempotency, request, {
    execute: () =>
      runAudited(
        logWriter,
        audit,
        async () => {
          for (let attempt = 1; ; attempt += 1) {
            const planned = await plan();
            const hashes = await rowHashesOf(planned.rows);
            if ((await validationHashOf(hashes)) !== validationHash) {
              throw new UsecaseError("CONFIRMATION_CHANGED");
            }
            const result = csvCommitResultOf(null, {
              request,
              results: planned.rows.map(({ result }, index) => ({
                ...result,
                confirmationHash: hashes[index]!.hash,
              })),
              committedAt: request.now,
              followUpPending: false,
              inputPending: false,
            });
            if (await planned.commit(result)) return result;
            if (attempt === PLAN_ATTEMPTS) throw new UsecaseError("VERSION_CONFLICT");
          }
        },
        (result) => ({ affectedCount: result.data.completedRowCount }),
      ),
  });
}

// --------------------------------------------------

/**
 * 管理者が変更する対象（評価軸・パッケージ）の、計画で照らす状態。
 */
export interface ManagedTarget {
  isPublic: boolean;
  manageable: boolean;
  version: number;
}

/**
 * 既存の対象を指定した行の、対象の重複・存在・管理権限・`version`を検査し、全行の誤りを返す。
 * 同じIDの2行目以降は`CSV_DUPLICATE_TARGET`とする。
 * 管理できない対象は、非公開なら`RESOURCE_NOT_FOUND`、公開なら`PERMISSION_DENIED`とする。
 * `targetOf`は、新規作成の行では`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
export function managedTargetErrorsOf<TInput>(
  rows: readonly CsvRow<TInput>[],
  targetOf: (input: TInput) => { id: string; expectedVersion: number } | null,
  current: ReadonlyMap<string, ManagedTarget>,
  idColumn: string,
): UsecaseFieldError[] {
  const seen = new Set<string>();
  return rows.flatMap(({ row, input }) => {
    const target = targetOf(input);
    if (target === null) return [];
    if (seen.has(target.id)) return [rowErrorOf(row, idColumn, "CSV_DUPLICATE_TARGET")];
    seen.add(target.id);
    const found = current.get(target.id);
    if (found === undefined) return [rowErrorOf(row, idColumn, "RESOURCE_NOT_FOUND")];
    if (!found.manageable) {
      return [
        rowErrorOf(row, idColumn, found.isPublic ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND"),
      ];
    }
    if (found.version !== target.expectedVersion) {
      return [rowErrorOf(row, "expectedVersion", "VERSION_CONFLICT")];
    }
    return [];
  });
}

/**
 * 計画した各行の、行番号と確認値を求める。
 */
function rowHashesOf(rows: readonly PlannedCsvChange<CsvChangeView>[]) {
  return Promise.all(rows.map(async ({ view }) => ({ row: view.row, hash: await rowHash(view) })));
}
