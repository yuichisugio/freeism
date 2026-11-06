import { Alert, Button, Spinner } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FileTrigger } from "react-aria-components";

import type { LedgerCsvCommit } from "../../shared/contracts/csv-import";
import type { SuccessBody } from "../../shared/contracts/success-body";
import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { ApiError, requestApi } from "../api/api-client";
import { formatMessage, useMessages } from "../i18n/messages";
import type { CsvConfirmation } from "../query/incomplete-operations";
import { useConfirmedCommit } from "../query/use-confirmed-commit";
import { CompletionNotice, ConfirmationPanel, WarningNotice } from "./confirmation-panel";
import { downloadFile } from "./download-file";
import { ProblemMessage } from "./problem-message";
import { useUnsavedChanges } from "./unsaved-changes";

/**
 * CSVの検証の内容のうち、全操作で共通に使う項目。
 * 同じ内容の新規行の組は、金額を扱わない操作では`totalAmount`を`null`とする。
 */
interface CsvPreview {
  rowCount: number;
  duplicateGroups: { rows: number[]; totalAmount: string | null }[];
  validationHash: string;
}

/**
 * CSVの確定の応答のうち、画面で使う進み具合。
 */
type CsvCommitProgress = Pick<
  LedgerCsvCommit,
  "completion" | "completedRowCount" | "lastCompletedRow"
>;

/**
 * CSVで行う操作。
 * 経路の`{operation}`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 */
type CsvOperation =
  | "evaluation-criteria"
  | "point-packages"
  | "direct-evaluations"
  | "monthly-evaluation-settings"
  | "exchange-rates"
  | "transfers"
  | "exchanges";

/**
 * CSVの操作ごとの、確定の操作の種別（operationId）と、全行を一括で確定するか（`bulk`）。
 * 操作の種別は、未完了の確定要求を操作ごとに保存して再開するために使う。
 * 一括で確定する操作は途中の行で止まらないため、残りの行ではなく、前の確定が反映されたかを確かめるよう案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
const CSV_OPERATIONS: Record<CsvOperation, { commitOperationId: string; bulk: boolean }> = {
  "evaluation-criteria": { commitOperationId: "commitEvaluationCriteriaCsv", bulk: true },
  "point-packages": { commitOperationId: "commitPointPackagesCsv", bulk: true },
  "direct-evaluations": { commitOperationId: "commitDirectEvaluationsCsv", bulk: false },
  "monthly-evaluation-settings": {
    commitOperationId: "commitMonthlyEvaluationSettingsCsv",
    bulk: false,
  },
  "exchange-rates": { commitOperationId: "commitExchangeRatesCsv", bulk: true },
  transfers: { commitOperationId: "commitTransfersCsv", bulk: false },
  exchanges: { commitOperationId: "commitExchangesCsv", bulk: false },
};

/**
 * 確定済みの行がある失敗の、確定した最後の行。
 * Problem Detailsの`lastCompletedRow`とし、なければ`null`とする。
 */
function lastCompletedRowOf(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.problem === null) return null;
  const lastCompletedRow: unknown = Reflect.get(error.problem, "lastCompletedRow");
  return typeof lastCompletedRow === "number" ? lastCompletedRow : null;
}

// --------------------------------------------------

/**
 * CSVの、テンプレート・入力例・列の説明・ファイルの選択・検証・確認・確定。
 * 全操作で共通に使い、確認に示す集計（`renderSummary`）と行ごとの内容（`renderRows`）を操作ごとに渡す。
 * テンプレートは列の見出しの1行に、`templateRows`の行（作成の初期値など）を続ける。
 * ファイルを選ぶとサーバーが全行を検証し、誤りは行・列・理由をまとめて示す。
 * 選び直したファイルは、全行を検証し直す。
 * 確定は`Idempotency-Key`を付けて送り、`INCOMPLETE`では同じファイルを自動で再送する。
 * 途中の行の失敗と、通信の失敗・5xxのように成否が分からない失敗では、本人が同じファイルを同じキーで再送できる。
 * そのとき、確定済みの行を重ねて反映しないよう案内し、確かめる先を操作ごとに示す。
 * 評価軸・パッケージ・交換倍率のCSVは全行を一括で確定するため、`INCOMPLETE`と途中の行の失敗は起きない。
 * これらの操作では、残りの行ではなく、前の確定が反映されたかを確かめてから取りやめるよう案内する。
 * 開き直した後の未完了の確定は、同じファイルを選び直して続けるか、取りやめるかを選ばせる。
 * 確定の前に確認した内容が変わった（`409 CONFIRMATION_CHANGED`）ら、同じファイルを検証し直して最新の内容を示す。
 * ただし一部の行を確定した後に変わった場合は、確定済みの行を重ねて反映しないよう、確定要求を取りやめて残りの行だけのファイルを選び直させる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロード
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../routes/settings/exchange.test.tsx
 * @see ../routes/settings/transfer.test.tsx
 * @see ../routes/criteria/new.test.tsx
 */
export function CsvImport<TPreview extends CsvPreview>({
  userId,
  operation,
  columns,
  example,
  templateRows = [],
  renderSummary,
  renderRows,
}: Readonly<{
  userId: string;
  operation: CsvOperation;
  columns: readonly { name: string; description: string }[];
  example: string;
  templateRows?: readonly string[];
  renderSummary: (preview: TPreview) => ReactNode;
  renderRows: (preview: TPreview) => ReactNode;
}>) {
  const messages = useMessages();
  const [file, setFile] = useState<File | null>(null);
  const [confirmationChanged, setConfirmationChanged] = useState(false);
  const [completedRowCount, setCompletedRowCount] = useState<number | null>(null);
  // 開き直した後に、選び直したファイルで再開した確定の、保存していた確認の結果。
  const [resumed, setResumed] = useState<CsvConfirmation | null>(null);
  // 一部の行を確定した後に、残りの行の確認した内容が変わって止めた確定の、確定した最後の行。
  const [stoppedAfterRow, setStoppedAfterRow] = useState<number | null>(null);
  const preview = useMutation({
    mutationFn: async (selected: File) => {
      const body = new FormData();
      body.set("file", selected);
      return (
        await requestApi<SuccessBody<TPreview>>(`/csv-imports/${operation}/preview`, { body })
      ).data;
    },
  });
  /**
   * 選んだファイルと、その確認の結果を捨てる。
   */
  const clearSelection = () => {
    setFile(null);
    setResumed(null);
    setConfirmationChanged(false);
    preview.reset();
  };
  const commit = useConfirmedCommit<CsvCommitProgress>({
    userId,
    operationId: CSV_OPERATIONS[operation].commitOperationId,
    path: `/csv-imports/${operation}`,
    onConfirmationChanged: (error) => {
      if (file === null) return;
      const lastRow = lastCompletedRowOf(error);
      // 一部の行を確定した後は、同じファイルを確認し直して新しく確定すると、確定済みの行を重ねて反映する。
      // そのため確認し直さずに止め、残りの行だけのファイルを選び直させる。
      // 保存した確定要求は、同じキーで送り直しても同じ失敗になるため、確定の部品が消す。
      if (lastRow !== null) {
        clearSelection();
        setStoppedAfterRow(lastRow);
        return;
      }
      setConfirmationChanged(true);
      preview.mutate(file);
    },
    onCompleted: (result) => {
      setCompletedRowCount(result.completedRowCount);
      clearSelection();
    },
  });
  // 選んだファイルと確認の結果は、確定が完了するまで未保存の入力として扱う。
  useUnsavedChanges(file !== null, () => clearSelection());

  // 確定に使う確認の結果。
  // 検証した結果か、再開した確定の保存していた結果とする。
  const confirmation: CsvConfirmation | null =
    preview.data === undefined
      ? resumed
      : { validationHash: preview.data.validationHash, rowCount: preview.data.rowCount };

  /**
   * 選んだファイルを検証する。
   * 未完了の確定を再開するときは、検証せずに同じ確定要求として送る。
   */
  const select = (files: FileList | null) => {
    const selected = files?.[0];
    if (selected === undefined) return;
    setFile(selected);
    setConfirmationChanged(false);
    setCompletedRowCount(null);
    setStoppedAfterRow(null);
    // 前のファイルの確定の失敗と、再送の操作の表示を消す。
    commit.reset();
    if (commit.pendingCsv !== null) {
      setResumed(commit.pendingCsv);
      commit.commit({ csv: { file: selected, ...commit.pendingCsv } });
      return;
    }
    setResumed(null);
    preview.mutate(selected);
  };

  // 確定した最後の行。
  // 失敗の応答になければ、失敗の前に受け取った進み具合の値とする。
  // 通信の失敗や5xxの応答には行がないため、自動の再送の途中で止まった場合も、確定済みの行を示す。
  const lastCompletedRow =
    lastCompletedRowOf(commit.error) ?? commit.progress?.lastCompletedRow ?? null;
  // 確認し直した`409 CONFIRMATION_CHANGED`は、確認し直したことの案内で示す。
  const commitError =
    commit.error instanceof ApiError && commit.error.code === "CONFIRMATION_CHANGED"
      ? null
      : commit.error;
  // 前の確定を取りやめて新しく送るときの、重ねて反映しないための案内と、確かめる先。
  const { bulk } = CSV_OPERATIONS[operation];
  const discardNotice = (
    <>
      <p>{bulk ? messages.csv.bulkDiscardNotice : messages.csv.discardNotice}</p>
      <p>{messages.csv.verifyNotices[operation]}</p>
    </>
  );
  const fileButton = (label: string) => (
    <FileTrigger acceptedFileTypes={[".csv", "text/csv"]} onSelect={select}>
      <Button variant="secondary" isDisabled={commit.isPending || preview.isPending}>
        <FileUp aria-hidden="true" size={16} />
        {label}
      </Button>
    </FileTrigger>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button
          variant="tertiary"
          onPress={() =>
            downloadFile(
              `${operation}.csv`,
              [columns.map((column) => column.name).join(","), ...templateRows, ""].join("\n"),
              "text/csv;charset=utf-8",
            )
          }
        >
          <Download aria-hidden="true" size={16} />
          {messages.csv.template}
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="font-bold">{messages.csv.example}</h3>
        <pre className="overflow-x-auto rounded bg-surface-secondary p-2 text-xs">{example}</pre>
      </div>
      <div className="flex flex-col gap-1 overflow-x-auto">
        <h3 className="font-bold">{messages.csv.columns}</h3>
        <table className="text-left text-sm">
          <thead>
            <tr>
              <th scope="col" className="pr-4">
                {messages.csv.column}
              </th>
              <th scope="col">{messages.csv.columnDescription}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <tr key={column.name}>
                <td className="pr-4 font-mono">{column.name}</td>
                <td>{column.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {commit.pendingCsv !== null ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.csv.pendingTitle}</Alert.Title>
            <Alert.Description>
              <p>
                {formatMessage(
                  bulk ? messages.csv.bulkPendingDescription : messages.csv.pendingDescription,
                  { rowCount: commit.pendingCsv.rowCount },
                )}
              </p>
              {discardNotice}
              <div className="mt-2 flex flex-wrap gap-2">
                {fileButton(messages.csv.chooseAgain)}
                <Button variant="danger-soft" onPress={commit.discardPending}>
                  {messages.csv.discard}
                </Button>
              </div>
            </Alert.Description>
          </Alert.Content>
        </Alert>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {fileButton(file === null ? messages.csv.chooseFile : messages.csv.chooseAgain)}
          {file !== null && (
            <span className="text-sm">
              {formatMessage(messages.csv.selectedFile, { name: file.name })}
            </span>
          )}
        </div>
      )}

      {confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}
      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <ProblemMessage error={preview.error} />}
      {preview.data !== undefined && file !== null && confirmation !== null && (
        <CsvConfirmationView
          preview={preview.data}
          summary={renderSummary(preview.data)}
          rows={renderRows(preview.data)}
          isCommitting={commit.isPending}
          onCommit={() => commit.commit({ csv: { file, ...confirmation } })}
        />
      )}

      {commit.isPending && commit.progress?.completion === "INCOMPLETE" && (
        <output className="block text-sm">
          {formatMessage(messages.csv.incomplete, {
            count: commit.progress.completedRowCount,
            lastRow: commit.progress.lastCompletedRow ?? "-",
            rowCount: confirmation?.rowCount ?? "-",
          })}
        </output>
      )}
      {commit.retryWaitSeconds !== null && (
        <output className="block text-sm">
          {formatMessage(messages.csv.waitingRetry, { seconds: commit.retryWaitSeconds })}
        </output>
      )}
      {commit.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {stoppedAfterRow !== null && (
        <WarningNotice
          title={formatMessage(messages.csv.stoppedAfterChange, {
            lastRow: stoppedAfterRow,
            nextRow: stoppedAfterRow + 1,
          })}
        >
          {discardNotice}
        </WarningNotice>
      )}
      {commitError !== null && (
        <div className="flex flex-col gap-2">
          <ProblemMessage error={commitError} />
          {commit.canResend && file !== null && confirmation !== null && (
            <>
              {lastCompletedRow !== null && (
                <p className="text-sm">
                  {formatMessage(messages.csv.partialFailure, { lastRow: lastCompletedRow })}
                </p>
              )}
              <div className="text-sm">{discardNotice}</div>
              <div className="flex flex-wrap gap-2">
                <Button onPress={() => commit.commit({ csv: { file, ...confirmation } })}>
                  {messages.csv.retry}
                </Button>
                <Button
                  variant="danger-soft"
                  onPress={() => {
                    commit.discardPending();
                    clearSelection();
                  }}
                >
                  {messages.csv.discard}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {completedRowCount !== null && (
        <CompletionNotice
          title={formatMessage(messages.csv.completed, { count: completedRowCount })}
        />
      )}
    </div>
  );
}

/**
 * CSVの検証の結果の確認。
 * 行数、操作ごとの集計、同じ内容の行の組、行ごとの内容を表示する。
 */
function CsvConfirmationView({
  preview,
  summary,
  rows,
  isCommitting,
  onCommit,
}: Readonly<{
  preview: CsvPreview;
  summary: ReactNode;
  rows: ReactNode;
  isCommitting: boolean;
  onCommit: () => void;
}>) {
  const messages = useMessages();
  return (
    <ConfirmationPanel
      actions={
        <Button isPending={isCommitting} onPress={onCommit}>
          {messages.csv.commit}
        </Button>
      }
    >
      <p className="text-sm">{formatMessage(messages.csv.rowCount, { count: preview.rowCount })}</p>
      {summary}
      {preview.duplicateGroups.length > 0 && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.csv.duplicates}</Alert.Title>
            <Alert.Description>
              <ul>
                {preview.duplicateGroups.map((group) => (
                  <li key={group.rows.join()}>
                    {group.totalAmount === null
                      ? formatMessage(messages.csv.duplicateGroupWithoutAmount, {
                          rows: group.rows.join(", "),
                        })
                      : formatMessage(messages.csv.duplicateGroup, {
                          rows: group.rows.join(", "),
                          total: formatAmountForDisplay(group.totalAmount),
                        })}
                  </li>
                ))}
              </ul>
            </Alert.Description>
          </Alert.Content>
        </Alert>
      )}
      <div className="overflow-x-auto">{rows}</div>
    </ConfirmationPanel>
  );
}

// --------------------------------------------------

/**
 * ポイントの増減を伴うCSVの確認に示す、評価軸ごとの増減の正負別の合計。
 * 評価軸の名前は`criterionNames`から引き、なければIDを示す。
 */
export function CsvAmountTotals({
  totals,
  criterionNames,
}: Readonly<{
  totals: readonly {
    evaluationCriterionId: string;
    positiveTotal: string;
    negativeTotal: string;
  }[];
  criterionNames: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-bold">{messages.csv.amountTotals}</h4>
      <ul className="text-sm">
        {totals.map((total) => (
          <li key={total.evaluationCriterionId}>
            {`${criterionNames.get(total.evaluationCriterionId) ?? total.evaluationCriterionId}: ${messages.csv.positiveTotal} ${formatAmountForDisplay(total.positiveTotal)} / ${messages.csv.negativeTotal} ${formatAmountForDisplay(total.negativeTotal)}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 評価軸・パッケージ・交換倍率のCSVの確認に示す、作成・更新・削除の件数。
 */
export function CsvChangeSummary({
  summary,
}: Readonly<{ summary: { createCount: number; updateCount: number; deleteCount: number } }>) {
  const messages = useMessages();
  return <p className="text-sm">{formatMessage(messages.csv.changeSummary, summary)}</p>;
}
