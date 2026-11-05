import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import {
  type AccountKey,
  type AccountState,
  type AccountWrite,
  applyAccountWrites,
} from "../../domain/points/point-account-plan";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { LogWriter } from "../ports/log-writer";
import type { AuditTarget } from "../run-audited";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import {
  type CsvCommitData,
  type CsvRow,
  type CsvRowResult,
  csvRowFailureOf,
  evaluateCsvRow,
  rowHash,
  type StoredCsvRowResult,
  validationHashOf,
} from "./csv-import";

/**
 * 計画した行に共通の項目。
 * `confirmationHash`は、その行の確認項目から`rowHash()`で求めた値とする。
 */
export interface PlannedCsvRow {
  row: number;
  confirmationHash: string;
}

/**
 * ポイントの増減を伴うCSVの、操作ごとの計画と確定。
 * 直接評価・月別設定・譲渡・交換の操作が実装する。
 */
export interface CsvRowCommitter<
  TInput,
  TPlanned extends PlannedCsvRow,
  TResult extends CsvRowResult,
> {
  /**
   * `planRows()`の1回のD1の呼び出し回数。
   */
  readonly planningCalls: number;

  /**
   * `commitUnit()`の1回の、試し直しを含めたD1の呼び出し回数の上限。
   */
  readonly unitCalls: number;

  /**
   * 同じ`Idempotency-Key`で確定した行があるかを返す。
   */
  hasCommittedRows(): Promise<boolean>;

  /**
   * 行を記載順に今の条件で検証・計算する。
   * 先の行の計算結果を後の行へ反映し、業務の条件を満たさない行は全行の誤りをまとめて`UsecaseError`で投げる。
   */
  planRows(rows: readonly CsvRow<TInput>[]): Promise<TPlanned[]>;

  /**
   * 計画した行の先頭から、1回の確定の単位を取り出す。
   */
  takeUnit(planned: readonly TPlanned[]): { unit: TPlanned[]; rest: TPlanned[] };

  /**
   * 単位の行を、`csvCommitResultOf()`で作った冪等性の結果と同じ一括確定で保存し、その結果を返す。
   * 確定の直前に読み直す範囲、確認値の照合、競合で試し直す条件は、操作ごとの実装が決める。
   * 同じキーの同じ行が先に確定していた場合と、競合が続いた場合は、確定せずに`null`を返す。
   */
  commitUnit(
    unit: readonly TPlanned[],
    current: IdempotencyResult<CsvCommitData<TResult>> | null,
    inputPending: boolean,
  ): Promise<IdempotencyResult<CsvCommitData<TResult>> | null>;
}

/**
 * 行順の確定が使う依存。
 */
export interface CsvRowCommitDependencies {
  idempotency: IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 続きを進めた後に、結果を読み直す呼び出し回数。
 */
const RESULT_REREAD_D1_CALLS = 1;

/**
 * ポイントの増減を伴うCSVを、行順に確定の単位ごとに確定する。
 * 最初の要求では、同じキーの確定済みの行があれば`IDEMPOTENCY_KEY_REUSED`とし、全行を計画して`validationHash`を照らしてから最初の単位を確定する。
 * 同じキーの再送では、確定済みの行は保存した確認値を使い、残りの行だけを今の条件で計画し直して、合わせた`validationHash`を照らす。
 * 予算が次の単位の確定に足りなければ止め、`completion: INCOMPLETE`の結果を返す。
 * 途中の行の業務の失敗は、確定済みの最後の行番号を`lastCompletedRow`に付けて投げ直す。
 * 1行以上を確定した後の想定外の失敗は、構造化ログに残して確定済みの行までの結果を返す。
 * 監査は、この要求で確定した行数を付けて1要求1件で記録する。
 * 行を確定しなかった成功（保存済みの結果を返す再送、続きの分配だけを進めた再送）は監査しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#条件変更と再送
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./commit-csv-rows.test.ts
 */
export async function commitCsvRows<
  TInput,
  TPlanned extends PlannedCsvRow,
  TResult extends CsvRowResult,
>(
  { idempotency, logWriter }: CsvRowCommitDependencies,
  committer: CsvRowCommitter<TInput, TPlanned, TResult>,
  {
    rows,
    validationHash,
    request,
    audit,
  }: {
    rows: readonly CsvRow<TInput>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditTarget;
  },
): Promise<IdempotencyResult<CsvCommitData<TResult>>> {
  const { budget } = idempotency.followUps;
  // この要求で計画した、まだ確定していない行。
  let remaining: TPlanned[] | null = null;
  let committedRowCount = 0;

  /**
   * 確定済みの行の後の行を計画し、確定済みの行の確認値と合わせて`validationHash`を照らす。
   */
  const planAfter = async (committed: readonly StoredCsvRowResult<TResult>[]) => {
    const planned = await committer.planRows(rows.slice(committed.length));
    const hashes = [
      ...committed.map(({ row, confirmationHash }) => ({ row, hash: confirmationHash })),
      ...planned.map(({ row, confirmationHash }) => ({ row, hash: confirmationHash })),
    ];
    if ((await validationHashOf(hashes)) !== validationHash) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    return planned;
  };

  /**
   * 計画した行の先頭の単位を確定し、残りの行を覚える。
   */
  const commitNext = async (
    planned: readonly TPlanned[],
    current: IdempotencyResult<CsvCommitData<TResult>> | null,
  ) => {
    const { unit, rest } = committer.takeUnit(planned);
    const result = await committer.commitUnit(unit, current, rest.length > 0);
    if (result === null) return null;
    committedRowCount += unit.length;
    remaining = rest;
    return result;
  };

  try {
    const result = await executeIdempotently(idempotency, request, {
      execute: async () => {
        if (await committer.hasCommittedRows()) throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
        const committed = await commitNext(await planAfter([]), null);
        // 同じキーの要求が先に確定したか、競合が続いたため、冪等な実行に結果を読み直させる。
        if (committed === null) throw new Error("The first CSV row unit was not committed.");
        return committed;
      },
      resumeNext: async (current) => {
        try {
          if (remaining === null) {
            const required = committer.planningCalls + committer.unitCalls + RESULT_REREAD_D1_CALLS;
            if (budget.remainingCalls() < required) return null;
            remaining = await planAfter(current.data.results);
          }
          if (
            remaining.length === 0 ||
            budget.remainingCalls() < committer.unitCalls + RESULT_REREAD_D1_CALLS
          ) {
            return null;
          }
          return await commitNext(remaining, current);
        } catch (error) {
          if (error instanceof UsecaseError) throw withLastCompletedRow(error, current);
          // 確定済みの行は保つため、構造化ログに残して、確定済みの行までの結果を返す。
          logWriter.write({
            level: "error",
            event: "CSV_ROW_UNIT_FAILED",
            ...audit,
            outcome: "FAILED",
            code: "INTERNAL_ERROR",
          });
          return null;
        }
      },
    });
    // 保存済みの結果を返すだけの再送では、成功の監査を重ねない。
    if (committedRowCount > 0) {
      logWriter.audit({
        ...audit,
        outcome: "SUCCESS",
        code: "OK",
        affectedCount: committedRowCount,
      });
    }
    return result;
  } catch (error) {
    if (error instanceof UsecaseError) {
      logWriter.audit({
        ...audit,
        outcome: "REJECTED",
        code: error.code,
        affectedCount: committedRowCount,
      });
    }
    throw error;
  }
}

/**
 * 口座を増減する行を計画した1行。
 */
export interface PlannedAccountRow<TInput, TEvaluated> extends PlannedCsvRow {
  request: TInput;
  evaluated: TEvaluated;
}

/**
 * 口座を増減する行（交換・譲渡）を、全行分を1回で読んだ状態から記載順に計算する。
 * 計算できた行の口座の最終値を状態へ反映してから次の行へ進み、計算できない行の誤りは全行分をまとめて投げる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
export async function planAccountRowsInOrder<
  TInput,
  TState extends { accounts: ReadonlyMap<AccountKey, AccountState> },
  TEvaluated extends { accountWrites: readonly AccountWrite[] },
>({
  rows,
  state,
  evaluate,
  confirmationOf,
  phase,
}: {
  rows: readonly CsvRow<TInput>[];
  state: TState;
  evaluate: (state: TState, input: TInput) => TEvaluated;
  confirmationOf: (input: TInput, evaluated: TEvaluated) => unknown;
  phase: "PREVIEW" | "COMMIT";
}): Promise<PlannedAccountRow<TInput, TEvaluated>[]> {
  let current = state;
  const errors: UsecaseFieldError[] = [];
  const planned: PlannedAccountRow<TInput, TEvaluated>[] = [];
  for (const { row, input } of rows) {
    const evaluated = evaluateCsvRow(row, () => evaluate(current, input));
    if (Array.isArray(evaluated)) {
      errors.push(...evaluated);
      continue;
    }
    current = {
      ...current,
      accounts: applyAccountWrites(current.accounts, evaluated.accountWrites),
    };
    planned.push({
      row,
      request: input,
      evaluated,
      confirmationHash: await rowHash(confirmationOf(input, evaluated)),
    });
  }
  if (errors.length > 0) throw csvRowFailureOf(errors, phase);
  return planned;
}

/**
 * 計画した行の先頭の1行を、1回の確定の単位として取り出す。
 */
export function takeFirstRow<T>(planned: readonly T[]): { unit: T[]; rest: T[] } {
  const [first, ...rest] = planned;
  return { unit: [first!], rest };
}

// --------------------------------------------------

/**
 * 業務の失敗に、確定済みの最後の行番号を付ける。
 * 確定済みの行がなければ、そのまま返す。
 */
function withLastCompletedRow(
  error: UsecaseError,
  { data }: IdempotencyResult<CsvCommitData<CsvRowResult>>,
): UsecaseError {
  if (data.lastCompletedRow === null) return error;
  return new UsecaseError(error.code, {
    ...error.details,
    lastCompletedRow: data.lastCompletedRow,
  });
}
