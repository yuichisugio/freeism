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
import { ProblemMessage } from "./problem-message";
import { useUnsavedChanges } from "./unsaved-changes";

/**
 * ポイントの増減を伴うCSVの検証の内容のうち、画面で共通に使う項目。
 */
interface LedgerCsvPreview {
  rowCount: number;
  amountTotals: { evaluationCriterionId: string; positiveTotal: string; negativeTotal: string }[];
  duplicateGroups: { rows: number[]; totalAmount: string | null }[];
  validationHash: string;
}

/**
 * CSVで行う、ポイントの増減を伴う操作。
 * 経路の`{operation}`とする。
 */
type LedgerCsvOperation = "exchanges" | "transfers";

/**
 * 確定の操作の種別（operationId）。
 * 未完了の確定要求を、操作ごとに保存して再開するために使う。
 */
const COMMIT_OPERATION_IDS: Record<LedgerCsvOperation, string> = {
  exchanges: "commitExchangesCsv",
  transfers: "commitTransfersCsv",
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

/**
 * CSVの見出しの1行を、テンプレートのファイルとしてダウンロードさせる。
 * ブラウザ内の`Blob`とオブジェクトURLのダウンロードリンクを使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvファイル日時
 */
function downloadTemplate(fileName: string, header: string): void {
  const url = URL.createObjectURL(new Blob([`${header}\n`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

// --------------------------------------------------

/**
 * ポイントの増減を伴うCSV（交換・譲渡）の、テンプレート・入力例・列の説明・ファイルの選択・検証・確認・確定。
 * ファイルを選ぶとサーバーが全行を検証し、誤りは行・列・理由をまとめて示す。
 * 選び直したファイルは、全行を検証し直す。
 * 確定は`Idempotency-Key`を付けて送り、`INCOMPLETE`では同じファイルを自動で再送する。
 * 途中の行の失敗と、通信の失敗・5xxのように成否が分からない失敗では、確定済みの行を重ねて反映しないよう案内し、本人が同じファイルを同じキーで再送できる。
 * 開き直した後の未完了の確定は、同じファイルを選び直して続けるか、取りやめるかを選ばせる。
 * 確定の前に確認した内容が変わった（`409 CONFIRMATION_CHANGED`）ら、同じファイルを検証し直して最新の内容を示す。
 * ただし一部の行を確定した後に変わった場合は、確定済みの行を重ねて反映しないよう、確定要求を取りやめて残りの行だけのファイルを選び直させる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロード
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../routes/settings/exchange.test.tsx
 * @see ../routes/settings/transfer.test.tsx
 */
export function LedgerCsvImport<TPreview extends LedgerCsvPreview>({
  userId,
  operation,
  columns,
  example,
  renderRows,
  criterionNamesOf,
}: Readonly<{
  userId: string;
  operation: LedgerCsvOperation;
  columns: readonly { name: string; description: string }[];
  example: string;
  renderRows: (preview: TPreview) => ReactNode;
  criterionNamesOf: (preview: TPreview) => ReadonlyMap<string, string>;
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
  const commit = useConfirmedCommit<LedgerCsvCommit>({
    userId,
    operationId: COMMIT_OPERATION_IDS[operation],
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

  // 確定に使う確認の結果。検証した結果か、再開した確定の保存していた結果とする。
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

  // 確定した最後の行。失敗の応答になければ、失敗の前に受け取った進み具合の値とする。
  // 通信の失敗や5xxの応答には行がないため、自動の再送の途中で止まった場合も、確定済みの行を示す。
  const lastCompletedRow =
    lastCompletedRowOf(commit.error) ?? commit.progress?.lastCompletedRow ?? null;
  // 確認し直した`409 CONFIRMATION_CHANGED`は、確認し直したことの案内で示す。
  const commitError =
    commit.error instanceof ApiError && commit.error.code === "CONFIRMATION_CHANGED"
      ? null
      : commit.error;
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
            downloadTemplate(`${operation}.csv`, columns.map((column) => column.name).join(","))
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
                {formatMessage(messages.csv.pendingDescription, {
                  rowCount: commit.pendingCsv.rowCount,
                })}
              </p>
              <p>{messages.csv.discardNotice}</p>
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
          criterionNames={criterionNamesOf(preview.data)}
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
          {messages.csv.discardNotice}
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
              <p className="text-sm">{messages.csv.discardNotice}</p>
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
 * 行数、評価軸ごとの増減の正負別の合計、同じ内容の行の組、行ごとの内容を表示する。
 */
function CsvConfirmationView({
  preview,
  criterionNames,
  rows,
  isCommitting,
  onCommit,
}: Readonly<{
  preview: LedgerCsvPreview;
  criterionNames: ReadonlyMap<string, string>;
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
      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-bold">{messages.csv.amountTotals}</h4>
        <ul className="text-sm">
          {preview.amountTotals.map((total) => (
            <li key={total.evaluationCriterionId}>
              {`${criterionNames.get(total.evaluationCriterionId) ?? total.evaluationCriterionId}: ${messages.csv.positiveTotal} ${formatAmountForDisplay(total.positiveTotal)} / ${messages.csv.negativeTotal} ${formatAmountForDisplay(total.negativeTotal)}`}
            </li>
          ))}
        </ul>
      </div>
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
