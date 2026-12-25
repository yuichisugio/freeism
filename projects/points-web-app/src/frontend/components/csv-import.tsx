import { Alert, Button, Spinner } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { FileTrigger } from "react-aria-components";

import type { LedgerCsvCommit } from "../../shared/contracts/csv-import";
import type { SuccessBody } from "../../shared/contracts/success-body";
import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { ApiError, requestApi } from "../api/api-client";
import { formatMessage, useMessages } from "../i18n/messages";
import { type CsvConfirmation, findIncompleteOperation } from "../query/incomplete-operations";
import { useConfirmedCommit } from "../query/use-confirmed-commit";
import { DeltaAmount } from "./amount";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
  WarningNotice,
} from "./confirmation-panel";
import { DataTable } from "./data-table";
import { downloadFile } from "./download-file";
import { ProblemMessage } from "./problem-message";
import { CriterionLink, ProfileSection } from "./target-display";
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
export type CsvOperation =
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
  "evaluation-criteria": { commitOperationId: "importEvaluationCriteriaCsv", bulk: true },
  "point-packages": { commitOperationId: "importPointPackagesCsv", bulk: true },
  "direct-evaluations": { commitOperationId: "importDirectEvaluationsCsv", bulk: false },
  "monthly-evaluation-settings": {
    commitOperationId: "importMonthlyEvaluationSettingsCsv",
    bulk: false,
  },
  "exchange-rates": { commitOperationId: "importExchangeRatesCsv", bulk: true },
  transfers: { commitOperationId: "importTransfersCsv", bulk: false },
  exchanges: { commitOperationId: "importExchangesCsv", bulk: false },
};

/**
 * CSVの操作の、確定の経路。
 */
const commitPathOf = (operation: CsvOperation) => `/csv-imports/${operation}`;

/**
 * 前に開いたときの、この操作のCSVの確定が未完了か。
 */
export function hasIncompleteCsvImport(userId: string, operation: CsvOperation): boolean {
  const { commitOperationId: operationId } = CSV_OPERATIONS[operation];
  return findIncompleteOperation({ userId, operationId, path: commitPathOf(operation) }) !== null;
}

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
 * 選ぶ前・確認・送信中・途中で止まった後は、その段階の内容だけを表示する。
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
        await requestApi<SuccessBody<TPreview>>(`${commitPathOf(operation)}/preview`, { body })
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
    path: commitPathOf(operation),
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
  const isBusy = commit.isPending || preview.isPending;
  const fileButton = (label: string, variant?: "outline" | "ghost") => (
    <FileTrigger acceptedFileTypes={[".csv", "text/csv"]} onSelect={select}>
      <Button variant={variant} size={variant === "ghost" ? "sm" : undefined} isDisabled={isBusy}>
        <FileUp aria-hidden="true" size={16} />
        {label}
      </Button>
    </FileTrigger>
  );
  // 同じファイルを同じキーで送り直せる、選んだファイルの確定の失敗か。
  const isResendable = commit.canResend && file !== null && confirmation !== null;
  const { data: previewData } = preview;
  const isReviewing =
    previewData !== undefined && file !== null && confirmation !== null && !isResendable;
  // 確認し直している間は、確認の代わりにファイルの選択を出さない。
  const isChoosing =
    !isReviewing && !isResendable && !commit.isPending && !(confirmationChanged && isBusy);

  return (
    <div className="flex flex-col gap-7">
      {completedRowCount !== null && (
        <CompletionNotice
          title={formatMessage(messages.csv.completed, { count: completedRowCount })}
        />
      )}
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
      {confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}

      {isReviewing && (
        <CsvConfirmationView
          preview={previewData}
          fileName={file.name}
          chooseAgain={fileButton(messages.csv.chooseAgain, "ghost")}
          summary={renderSummary(previewData)}
          rows={renderRows(previewData)}
          isCommitting={commit.isPending}
          onCancel={() => {
            commit.reset();
            clearSelection();
          }}
          onCommit={() => commit.commit({ csv: { file, ...confirmation } })}
        />
      )}
      {isChoosing &&
        (commit.pendingCsv !== null ? (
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
          <div className="grid justify-items-center gap-2.5 rounded-3xl border border-dashed border-field-border px-4 py-8">
            {file !== null && (
              <p className="text-[13px] wrap-anywhere text-muted">
                {formatMessage(messages.csv.selectedFile, { name: file.name })}
              </p>
            )}
            {fileButton(file === null ? messages.csv.chooseFile : messages.csv.chooseAgain)}
            <Button
              variant="ghost"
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
        ))}

      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <ProblemMessage error={preview.error} />}
      {commit.isPending && (
        <div className="flex items-center gap-3 rounded-3xl border border-border bg-surface p-4.5">
          <Spinner size="sm" aria-label={messages.loadState.loading} />
          <div>
            {commit.progress?.completion === "INCOMPLETE" && (
              <output className="block">
                {formatMessage(messages.csv.incomplete, {
                  count: commit.progress.completedRowCount,
                  lastRow: commit.progress.lastCompletedRow ?? "-",
                  rowCount: confirmation?.rowCount ?? "-",
                })}
              </output>
            )}
            {commit.retryWaitSeconds !== null && (
              <output className="block">
                {formatMessage(messages.csv.waitingRetry, { seconds: commit.retryWaitSeconds })}
              </output>
            )}
          </div>
        </div>
      )}
      {commitError !== null && (
        <div className="flex flex-col gap-3">
          <ProblemMessage error={commitError} />
          {isResendable && (
            <CsvResendView
              lastCompletedRow={lastCompletedRow}
              discardNotice={discardNotice}
              onDiscard={() => {
                commit.discardPending();
                commit.reset();
                clearSelection();
              }}
              onResend={() => commit.commit({ csv: { file, ...confirmation } })}
            />
          )}
        </div>
      )}

      {isChoosing && (
        <>
          <ProfileSection title={messages.csv.columns}>
            <DataTable
              label={messages.csv.columns}
              columns={[{ label: messages.csv.column }, { label: messages.csv.columnDescription }]}
              rows={columns.map((column) => ({
                key: column.name,
                cells: [
                  <code key="name" className="font-mono text-[13px] max-md:wrap-anywhere">
                    {column.name}
                  </code>,
                  column.description,
                ],
              }))}
            />
          </ProfileSection>
          <ProfileSection title={messages.csv.example}>
            <pre className="overflow-x-auto rounded-3xl bg-surface-secondary p-3.5 font-mono text-[13px]">
              {example}
            </pre>
          </ProfileSection>
        </>
      )}
    </div>
  );
}

/**
 * 途中で止まった確定の、確定した行の案内と、再送と取りやめの操作。
 * 確認の代わりに表示するため、表示したときに再送のボタンへフォーカスを移す。
 */
function CsvResendView({
  lastCompletedRow,
  discardNotice,
  onDiscard,
  onResend,
}: Readonly<{
  lastCompletedRow: number | null;
  discardNotice: ReactNode;
  onDiscard: () => void;
  onResend: () => void;
}>) {
  const messages = useMessages();
  const resendRef = useRef<HTMLButtonElement>(null);
  useEffect(() => resendRef.current?.focus(), []);
  return (
    <>
      {lastCompletedRow !== null && (
        <p>{formatMessage(messages.csv.partialFailure, { lastRow: lastCompletedRow })}</p>
      )}
      <div className="text-muted">{discardNotice}</div>
      <FormActions>
        <Button variant="danger-soft" onPress={onDiscard}>
          {messages.csv.discard}
        </Button>
        <Button ref={resendRef} onPress={onResend}>
          {messages.csv.retry}
        </Button>
      </FormActions>
    </>
  );
}

/**
 * CSVの検証の結果の確認。
 * ファイル名と行数、同じ内容の行の組、操作ごとの集計、行ごとの内容を表示する。
 */
function CsvConfirmationView({
  preview,
  fileName,
  chooseAgain,
  summary,
  rows,
  isCommitting,
  onCancel,
  onCommit,
}: Readonly<{
  preview: CsvPreview;
  fileName: string;
  chooseAgain: ReactNode;
  summary: ReactNode;
  rows: ReactNode;
  isCommitting: boolean;
  onCancel: () => void;
  onCommit: () => void;
}>) {
  const messages = useMessages();
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={isCommitting} onPress={onCancel}>
            {messages.form.edit}
          </Button>
          <Button isPending={isCommitting} onPress={onCommit}>
            {messages.csv.commit}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="wrap-anywhere text-muted">
          {`${fileName}・${formatMessage(messages.csv.rowCount, { count: preview.rowCount })}`}
        </p>
        {chooseAgain}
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
      {summary}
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
    <DataTable
      label={messages.csv.amountTotals}
      columns={[
        { label: messages.csv.amountTotals },
        { label: messages.csv.positiveTotal, isNumber: true },
        { label: messages.csv.negativeTotal, isNumber: true },
      ]}
      rows={totals.map(({ evaluationCriterionId: id, positiveTotal, negativeTotal }) => ({
        key: id,
        cells: [
          <CriterionLink
            key="criterion"
            id={id}
            name={criterionNames.get(id) ?? id}
            hasId={false}
          />,
          <DeltaAmount key="positive" value={positiveTotal} />,
          <DeltaAmount key="negative" value={negativeTotal} />,
        ],
      }))}
    />
  );
}

/**
 * 評価軸・パッケージ・交換倍率のCSVの確認に示す、作成・更新・削除の件数。
 */
export function CsvChangeSummary({
  summary,
}: Readonly<{ summary: { createCount: number; updateCount: number; deleteCount: number } }>) {
  const messages = useMessages();
  return <p>{formatMessage(messages.csv.changeSummary, summary)}</p>;
}
