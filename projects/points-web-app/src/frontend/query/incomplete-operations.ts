/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
const INCOMPLETE_OPERATIONS_STORAGE_KEY = "freeism-incomplete-operations";

/**
 * JSONの確定要求を、画面を開いたときに自動で再開する期間（保存から24時間）。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
const RESUMABLE_PERIOD_MS = 24 * 60 * 60 * 1000;

/**
 * CSVの確定で、ファイルの内容の代わりに保存する確認の結果。
 */
export interface CsvConfirmation {
  validationHash: string;
  rowCount: number;
}

/**
 * 未完了の確定要求の1件。
 * `operationId`は操作の種別、`path`は`/api/v1`より後の経路、`createdAt`はISO 8601の保存日時とする。
 * JSONの確定は要求本文`body`を、CSVの確定はファイルの内容を保存せず`csv`の確認の結果を持つ。
 */
export type IncompleteOperation = {
  userId: string;
  operationId: string;
  path: string;
  idempotencyKey: string;
  createdAt: string;
} & ({ body: unknown } | { csv: CsvConfirmation });

/**
 * 保存した未完了の確定要求を読む。
 * 保存領域を使えない環境では、保存していないものとして扱う。
 */
function readOperations(): IncompleteOperation[] {
  try {
    return JSON.parse(
      localStorage.getItem(INCOMPLETE_OPERATIONS_STORAGE_KEY) ?? "[]",
    ) as IncompleteOperation[];
  } catch {
    return [];
  }
}

/**
 * 未完了の確定要求の一覧を保存する。
 * 保存できない環境では、画面を開いている間の自動再送だけを行う。
 */
function writeOperations(operations: IncompleteOperation[]): void {
  try {
    if (operations.length === 0) localStorage.removeItem(INCOMPLETE_OPERATIONS_STORAGE_KEY);
    else localStorage.setItem(INCOMPLETE_OPERATIONS_STORAGE_KEY, JSON.stringify(operations));
  } catch {
    // プライベートモードの制限などで保存できない場合は、開き直した後の再開だけを諦める。
  }
}

// --------------------------------------------------

/**
 * 確定要求を送る前に保存する。
 * 同じ`Idempotency-Key`の要求は、保存し直さない。
 * @see ./use-confirmed-commit.test.tsx
 */
export function saveIncompleteOperation(operation: IncompleteOperation): void {
  const operations = readOperations();
  if (operations.some(({ idempotencyKey }) => idempotencyKey === operation.idempotencyKey)) return;
  writeOperations([...operations, operation]);
}

/**
 * 確定要求を消す。
 * 完了したとき、再送できない失敗で終わったとき、本人が内容を変えて確定し直したときと取りやめたときに使う。
 */
export function removeIncompleteOperation(idempotencyKey: string): void {
  writeOperations(
    readOperations().filter((operation) => operation.idempotencyKey !== idempotencyKey),
  );
}

/**
 * 保存から24時間を過ぎたJSONの確定要求か。
 * サーバーは完了した確定の結果を完了から24時間だけ照合に使い、確定要求は送る前に保存するため、保存から24時間以内なら同じキーの再送を二重に処理しない。
 * CSVの確定要求は、本人がファイルを選び直して再送するか取りやめるかを決めるため、時間では区切らない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
function isExpiredJsonOperation(operation: IncompleteOperation, now: number): boolean {
  return "body" in operation && now - Date.parse(operation.createdAt) >= RESUMABLE_PERIOD_MS;
}

/**
 * 同じ利用者・操作・経路の未完了の確定要求のうち、最も古いものを返す。
 * 別のユーザーIDの要求は返さない。
 * 保存から24時間を過ぎたJSONの確定要求は、送らずに消す。
 */
export function findIncompleteOperation({
  userId,
  operationId,
  path,
}: Pick<IncompleteOperation, "userId" | "operationId" | "path">): IncompleteOperation | null {
  const now = Date.now();
  const operations = readOperations();
  const resumableOperations = operations.filter(
    (operation) => !isExpiredJsonOperation(operation, now),
  );
  if (resumableOperations.length < operations.length) writeOperations(resumableOperations);
  return (
    resumableOperations.find(
      (operation) =>
        operation.userId === userId &&
        operation.operationId === operationId &&
        operation.path === path,
    ) ?? null
  );
}
