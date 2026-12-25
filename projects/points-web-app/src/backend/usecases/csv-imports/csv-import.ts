import type BigNumber from "bignumber.js";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  completionOf,
  createIdempotencyResult,
  type IdempotencyCompletion,
  type IdempotencyResult,
  progressIdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import { formatAmount, parseAmount } from "../../domain/money/amount";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import { UsecaseError, type UsecaseErrorCode, type UsecaseFieldError } from "../usecase-error";

/**
 * CSVのデータ行の1件。
 * `row`は見出しを1行目とする解析後の行番号、`input`は列の値を検証した行の入力とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
export interface CsvRow<T> {
  row: number;
  input: T;
}

/**
 * 行番号と、その行の確認値。
 */
export interface CsvRowHash {
  row: number;
  hash: string;
}

/**
 * 行の確認値を求める。
 * `confirmation`は、その操作のフォームの確認と同じ確認項目とし、残高など画面で照らさない値を含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export function rowHash(confirmation: unknown): Promise<string> {
  return hashCanonicalJson(confirmation);
}

/**
 * 全行の行番号と確認値の並びから、確認内容の`validationHash`を求める。
 * @see ./csv-import.test.ts
 */
export function validationHashOf(rows: readonly CsvRowHash[]): Promise<string> {
  return hashCanonicalJson({ rows: rows.map(({ row, hash }) => ({ row, hash })) });
}

/**
 * 確定要求の内容の`requestHash`を、ファイルのSHA-256と`validationHash`から求める。
 * 同じキーで違うファイルか違う確認内容を送った再送を、`IDEMPOTENCY_KEY_REUSED`にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export function requestHashOf(content: {
  fileSha256: string;
  validationHash: string;
}): Promise<string> {
  return hashCanonicalJson(content);
}

// --------------------------------------------------

/**
 * 対象の重複・存在・権限・`version`の行の誤りの、修正の説明。
 */
const ROW_ERROR_MESSAGES = {
  CSV_DUPLICATE_TARGET: "Specify each target only once in the file.",
  RESOURCE_NOT_FOUND: "Specify an existing target that you can view.",
  PERMISSION_DENIED: "Specify a target that you can manage.",
  VERSION_CONFLICT: "Check the latest version and fix the file.",
} as const;

/**
 * 対象の行の誤りのコード。
 */
export type CsvRowErrorCode = keyof typeof ROW_ERROR_MESSAGES;

/**
 * 行番号と列名を付けた、対象の行の誤りを作る。
 * 列に対応しない誤りは、`field`を省く。
 */
export function rowErrorOf(
  row: number,
  field: string | undefined,
  code: CsvRowErrorCode,
): UsecaseFieldError {
  return {
    row,
    ...(field === undefined ? {} : { field }),
    code,
    message: ROW_ERROR_MESSAGES[code],
  };
}

/**
 * 確定で、値の誤りがないときに最上位のコードにする行の誤り。
 * 優先の高い順（403、409）に並べる。
 */
const COMMIT_FAILURE_PRIORITY = [
  "PERMISSION_DENIED",
  "VERSION_CONFLICT",
] as const satisfies readonly UsecaseErrorCode[];

/**
 * 行順に確定する操作で、行ごとの実行不可・残高不足などを表す操作固有のコード。
 * 確定で値・権限・`version`の誤りがなければ、最初の行のこのコードを最上位のコードにする。
 */
const OPERATION_FAILURE_CODES: ReadonlySet<string> = new Set<UsecaseErrorCode>([
  "EXCHANGE_DISABLED",
  "EXCHANGE_RATE_UNAVAILABLE",
  "TRANSFER_DISABLED",
  "INSUFFICIENT_BALANCE",
  "ACCOUNTS_CONNECTION_NOT_ACTIVE",
  "MONTHLY_EVALUATION_IN_PROGRESS",
  "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
]);

/**
 * 全行の業務の誤りを、1つの例外にする。
 * 検証は常に`422 VALIDATION_FAILED`とする。
 * 確定は`422 VALIDATION_FAILED`、`403 PERMISSION_DENIED`、`409 VERSION_CONFLICT`、最初の行の操作固有のコードの順に優先し、それ以外の誤りが1つでもあれば422とする。
 * `errors[]`には、どちらも全行の誤りを入れる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ./csv-import.test.ts
 */
export function csvRowFailureOf(
  errors: UsecaseFieldError[],
  phase: "PREVIEW" | "COMMIT",
): UsecaseError {
  const codes = new Set(errors.map(({ code }) => code));
  const priorityCode = COMMIT_FAILURE_PRIORITY.find((code) => codes.has(code));
  const onlyRowFailures = [...codes].every(
    (code) =>
      (COMMIT_FAILURE_PRIORITY as readonly string[]).includes(code) ||
      OPERATION_FAILURE_CODES.has(code),
  );
  if (phase === "PREVIEW" || !onlyRowFailures) {
    return new UsecaseError("VALIDATION_FAILED", { errors });
  }
  const code =
    priorityCode ??
    (errors.find(({ code }) => OPERATION_FAILURE_CODES.has(code))!.code as UsecaseErrorCode);
  return new UsecaseError(code, { errors });
}

/**
 * 行の計算が投げた業務の失敗を、その行の誤りにする。
 * 入力エラーは、項目名と同じ列名のまま行番号を付け、操作固有のコードは列を持たない行の誤りにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ./csv-import.test.ts
 */
export function rowErrorsOfFailure(row: number, failure: UsecaseError): UsecaseFieldError[] {
  if (failure.code === "VALIDATION_FAILED" && failure.details.errors !== undefined) {
    return failure.details.errors.map((error) => ({ ...error, row }));
  }
  return [{ row, code: failure.code, message: "Fix this row and upload the file again." }];
}

/**
 * 1行を計算し、業務の条件で計算できなければ、その行の誤りを返す。
 * 行順に計算するCSVで、計算できない行があっても後の行の誤りまで集めるために使う。
 */
export function evaluateCsvRow<T>(row: number, evaluate: () => T): T | UsecaseFieldError[] {
  try {
    return evaluate();
  } catch (error) {
    if (error instanceof UsecaseError) return rowErrorsOfFailure(row, error);
    throw error;
  }
}

// --------------------------------------------------

/**
 * 確定した行の結果に共通の項目。
 */
export interface CsvRowResult {
  row: number;
}

/**
 * 冪等性の結果に保存する、確定した行の結果。
 * `confirmationHash`は、再送で確定済みの行を計算し直さずに`validationHash`を照らすための内部の値とし、応答では外す。
 */
export type StoredCsvRowResult<T extends CsvRowResult> = T & { confirmationHash: string };

/**
 * CSVの確定の結果。
 * 状態は常に200とし、`completion`・確定済みの行数・最後の行番号・これまでに確定した行を持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
export interface CsvCommitData<T extends CsvRowResult> {
  completion: IdempotencyCompletion;
  completedRowCount: number;
  lastCompletedRow: number | null;
  results: StoredCsvRowResult<T>[];
}

/**
 * 確定の応答の`data`。
 */
export type CsvCommitResponse<T extends CsvRowResult> = Omit<CsvCommitData<T>, "results"> & {
  results: T[];
};

/**
 * 単位を確定した後の冪等性の結果を作る。
 * `current`が`null`なら最初の単位として結果を作り、それ以外は保存した結果へ行を書き足す。
 * @see ./csv-import.test.ts
 */
export function csvCommitResultOf<T extends CsvRowResult>(
  current: IdempotencyResult<CsvCommitData<T>> | null,
  {
    request,
    results,
    committedAt,
    ...pending
  }: {
    request: Pick<IdempotentRequest, "scope" | "requestHash">;
    results: readonly StoredCsvRowResult<T>[];
    committedAt: number;
    followUpPending: boolean;
    inputPending: boolean;
  },
): IdempotencyResult<CsvCommitData<T>> {
  const allResults = [...(current?.data.results ?? []), ...results];
  const data: CsvCommitData<T> = {
    completion: completionOf(pending),
    completedRowCount: allResults.length,
    lastCompletedRow: allResults.at(-1)?.row ?? null,
    results: allResults,
  };
  if (current !== null)
    return progressIdempotencyResult(current, { data, committedAt, ...pending });
  return createIdempotencyResult({
    scope: request.scope,
    requestHash: request.requestHash,
    status: 200,
    resultId: null,
    data,
    committedAt,
    ...pending,
  });
}

/**
 * 確定の結果から、行の確認値を外した応答の`data`を作る。
 */
export function csvCommitResponseOf<T extends CsvRowResult>({
  results,
  ...data
}: CsvCommitData<T>): CsvCommitResponse<T> {
  return {
    ...data,
    results: results.map(({ confirmationHash: _hash, ...result }) => result as unknown as T),
  };
}

// --------------------------------------------------

/**
 * 同じ内容の新規行の組。
 * 金額を扱わない操作では`totalAmount`を`null`とする。
 */
export interface DuplicateGroup {
  rows: number[];
  totalAmount: string | null;
}

/**
 * 同じ内容の新規行を、最初の行の順に組にする。
 * `key`は、操作ごとに同じ内容とみなす項目から作った文字列とする。
 * 金額を扱う行は、組の合計額を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 * @see ./csv-import.test.ts
 */
export function duplicateGroupsOf(
  rows: readonly { row: number; key: string; amount: BigNumber | null }[],
): DuplicateGroup[] {
  const groups = new Map<string, { rows: number[]; total: BigNumber | null }>();
  for (const { row, key, amount } of rows) {
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { rows: [row], total: amount });
    } else {
      group.rows.push(row);
      group.total = amount === null ? null : (group.total?.plus(amount) ?? null);
    }
  }
  return [...groups.values()]
    .filter((group) => group.rows.length > 1)
    .map((group) => ({
      rows: group.rows,
      totalAmount: group.total === null ? null : formatAmount(group.total),
    }));
}

/**
 * 評価軸ごとの増減額の正の合計と負の合計。
 */
export interface AmountTotal {
  evaluationCriterionId: string;
  positiveTotal: string;
  negativeTotal: string;
}

/**
 * 符号付きの増減額を、評価軸ごとに正の合計と負の合計へ集計し、最初に現れた順で返す。
 * 符号は操作ごとに呼び出し側で決める（直接評価は符号どおり、譲渡は送信者の負、交換は元を負・先を正、月別設定は差額の正負）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 * @see ./csv-import.test.ts
 */
export function amountTotalsOf(
  changes: readonly { evaluationCriterionId: string; amount: BigNumber }[],
): AmountTotal[] {
  const totals = new Map<string, { positive: BigNumber; negative: BigNumber }>();
  for (const { evaluationCriterionId, amount } of changes) {
    const total = totals.get(evaluationCriterionId) ?? {
      positive: parseAmount("0"),
      negative: parseAmount("0"),
    };
    if (amount.isPositive()) total.positive = total.positive.plus(amount);
    else total.negative = total.negative.plus(amount);
    totals.set(evaluationCriterionId, total);
  }
  return [...totals].map(([evaluationCriterionId, { positive, negative }]) => ({
    evaluationCriterionId,
    positiveTotal: formatAmount(positive),
    negativeTotal: formatAmount(negative),
  }));
}

// --------------------------------------------------

/**
 * 行順に確定するCSVの、確認画面に表示する1行の計画。
 * `amounts`は評価軸ごとの符号付きの増減額、`duplicate`は同じ内容の新規行を見分ける鍵と、組の合計に足す額とする。
 */
export interface CsvRowPreviewSource<TView> {
  row: number;
  confirmationHash: string;
  view: TView;
  amounts: readonly { evaluationCriterionId: string; amount: BigNumber }[];
  duplicate: { key: string; amount: BigNumber | null } | null;
}

/**
 * 行順に確定するCSVの検証の応答。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export interface CsvRowPreview<TView> {
  rowCount: number;
  rows: TView[];
  amountTotals: AmountTotal[];
  duplicateGroups: DuplicateGroup[];
  validationHash: string;
}

/**
 * 計画した全行から、行順に確定するCSVの検証の応答を作る。
 */
export async function csvRowPreviewOf<TView>(
  rows: readonly CsvRowPreviewSource<TView>[],
): Promise<CsvRowPreview<TView>> {
  return {
    rowCount: rows.length,
    rows: rows.map(({ view }) => view),
    amountTotals: amountTotalsOf(rows.flatMap(({ amounts }) => amounts)),
    duplicateGroups: duplicateGroupsOf(
      rows.flatMap(({ row, duplicate }) => (duplicate === null ? [] : [{ row, ...duplicate }])),
    ),
    validationHash: await validationHashOf(
      rows.map(({ row, confirmationHash }) => ({ row, hash: confirmationHash })),
    ),
  };
}
