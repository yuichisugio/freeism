import { vi } from "vite-plus/test";

import type { TestBrowser } from "./test-browser";

let idempotencyKeyCount = 0;

/**
 * 見出しと行のセルから、CSVの本文を作る。
 * カンマ・二重引用符・改行を含むセルは、二重引用符で囲む。
 */
export function csvTextOf(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) =>
    cells.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(",");
  return [header, ...rows].map(line).join("\n");
}

/**
 * CSVの本文を`file`に入れたフォームを作る。
 */
function formOf(csv: string, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.append("file", new File([csv], "rows.csv", { type: "text/csv" }));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

/**
 * CSVの検証を送る。
 */
export function previewCsv(
  browser: TestBrowser,
  operation: string,
  csv: string,
): Promise<Response> {
  return browser.fetch(`/api/v1/csv-imports/${operation}/preview`, {
    method: "QUERY",
    body: formOf(csv),
  });
}

/**
 * CSVの確定を送る。
 * `idempotencyKey`を省いた場合は、毎回違うキーにする。
 */
export function commitCsv(
  browser: TestBrowser,
  operation: string,
  csv: string,
  validationHash: string,
  idempotencyKey = `csv-key-${++idempotencyKeyCount}`,
): Promise<Response> {
  return browser.fetch(`/api/v1/csv-imports/${operation}`, {
    method: "POST",
    headers: { "idempotency-key": idempotencyKey },
    body: formOf(csv, { validationHash }),
  });
}

/**
 * CSVを検証し、成功した検証の`validationHash`で確定して、確定の応答を返す。
 */
export async function previewAndCommitCsv(
  browser: TestBrowser,
  operation: string,
  csv: string,
): Promise<Response> {
  const preview = await previewCsv(browser, operation, csv);
  const { data } = await preview.json<{ data: { validationHash: string } }>();
  return commitCsv(browser, operation, csv, data.validationHash);
}

/**
 * 監査ログの出力を捕まえ、記録した項目の一覧を返す関数を作る。
 */
export function captureAuditLogs(): () => Record<string, unknown>[] {
  const output = vi.spyOn(console, "info").mockImplementation(() => {});
  return () =>
    output.mock.calls
      .map(([entry]) => entry as Record<string, unknown>)
      .filter((entry) => entry.event === "AUDIT");
}

/**
 * 行順に確定するCSVの確定の応答の`data`。
 */
export interface CsvRowCommitData<T = { row: number; firstLedgerEntryId: string | null }> {
  completion: "COMPLETED" | "INCOMPLETE";
  completedRowCount: number;
  lastCompletedRow: number | null;
  results: T[];
}

/**
 * CSVの失敗の応答の、状態・コード・行ごとの誤り・確定済みの最後の行番号を返す。
 */
export async function csvProblemOf(response: Response) {
  const body = await response.json<{
    code: string;
    errors?: { row?: number; field?: string; code: string }[];
    lastCompletedRow?: number;
  }>();
  return {
    status: response.status,
    code: body.code,
    errors: body.errors?.map(({ row, field, code }) => ({ row, field, code })),
    lastCompletedRow: body.lastCompletedRow,
  };
}

/**
 * 同じ確定要求を、完了するまで（最大`maxAttempts`回）送り直し、各応答の`data`を返す。
 * `send`は、同じファイル・`validationHash`・`Idempotency-Key`で確定を送る関数とする。
 */
export async function resendUntilCompleted<T>(
  send: () => Promise<Response>,
  first: CsvRowCommitData<T>,
  maxAttempts = 10,
): Promise<CsvRowCommitData<T>[]> {
  const responses = [first];
  while (responses.at(-1)!.completion === "INCOMPLETE" && responses.length <= maxAttempts) {
    const response = await send();
    if (response.status !== 200) throw new Error(`Unexpected status: ${response.status}`);
    responses.push((await response.json<{ data: CsvRowCommitData<T> }>()).data);
  }
  return responses;
}
