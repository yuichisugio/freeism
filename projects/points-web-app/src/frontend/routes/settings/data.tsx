import { Alert, Button, Card, Chip, Spinner } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileUp } from "lucide-react";
import { useState } from "react";
import { FileTrigger } from "react-aria-components";

import {
  DATA_EXPORT_BYTE_LIMIT,
  DATA_EXPORT_FORMAT_VERSION,
} from "../../../shared/contracts/data-export";
import type {
  SettingsRestorePreview,
  SettingsRestoreResult,
} from "../../../shared/contracts/settings-restore";
import { requestApi } from "../../api/api-client";
import { Amount } from "../../components/amount";
import {
  CompletionNotice,
  ConfirmationPanel,
  WarningNotice,
} from "../../components/confirmation-panel";
import { DataTable } from "../../components/data-table";
import { downloadFile } from "../../components/download-file";
import { ProblemMessage } from "../../components/problem-message";
import { Row, RowList } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { FieldList, ProfileSection } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatShare } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, useMessages } from "../../i18n/messages";
import { type PreviewCommit, usePreviewCommit } from "../../query/use-preview-commit";

export const Route = createFileRoute("/settings/data")({
  component: DataPage,
});

/**
 * 設定の復元の確認と確定の本文。
 * 選んだファイルの形式のバージョンと設定の区画とし、記録の区画とエクスポートの日時は送らない。
 */
interface RestoreRequest {
  formatVersion: number;
  settings: Record<string, unknown>;
}

/**
 * 選んだファイルを読めなかった理由。
 */
type RestoreFileError = "fileTooLarge" | "fileInvalid" | "formatUnsupported";

/**
 * 選んだファイルを、設定の復元の本文として読む。
 * 5MiBを超えるファイル、JSONとして読めないファイル、対応しない形式のバージョンは、確認を送らずに理由を返す。
 * 設定の区画の中身は、サーバーが確認で検証する。
 */
async function readRestoreFile(file: File): Promise<RestoreRequest | RestoreFileError> {
  if (file.size > DATA_EXPORT_BYTE_LIMIT) return "fileTooLarge";
  let content: unknown;
  try {
    content = JSON.parse(await file.text());
  } catch {
    return "fileInvalid";
  }
  if (typeof content !== "object" || content === null) return "fileInvalid";
  const formatVersion: unknown = Reflect.get(content, "formatVersion");
  const settings: unknown = Reflect.get(content, "settings");
  if (formatVersion !== DATA_EXPORT_FORMAT_VERSION) return "formatUnsupported";
  if (typeof settings !== "object" || settings === null) return "fileInvalid";
  return { formatVersion, settings: settings as Record<string, unknown> };
}

/**
 * ファイルの中の項目の位置（`settings.evaluationCriteria.0`など）にある対象の名前を返す。
 * 名前のない項目（プロフィール・交換倍率）は`null`とする。
 */
function nameAtPath(request: RestoreRequest, sourcePath: string): string | null {
  const target = sourcePath
    .split(".")
    .reduce<unknown>(
      (current, key) =>
        typeof current === "object" && current !== null ? Reflect.get(current, key) : undefined,
      request,
    );
  const name: unknown =
    typeof target === "object" && target !== null ? Reflect.get(target, "name") : undefined;
  return typeof name === "string" ? name : null;
}

/**
 * 復元するファイルの項目の、対象の名前と位置。
 */
function SourceItem({
  request,
  sourcePath,
}: Readonly<{ request: RestoreRequest; sourcePath: string }>) {
  return (
    <>
      {nameAtPath(request, sourcePath)}
      <span className="block font-mono text-xs break-all text-muted">{sourcePath}</span>
    </>
  );
}

// --------------------------------------------------

/**
 * データの出力と復元の画面。
 * 本人のデータのJSONエクスポートの保存と、エクスポートしたファイルからの設定の復元を行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ./data.test.tsx
 */
function DataPage() {
  const messages = useMessages();
  return (
    <SettingsLayout title={messages.pageTitles.data}>
      {(user) => (
        <>
          <ExportSection userId={user.id} />
          <RestoreSection userId={user.id} />
        </>
      )}
    </SettingsLayout>
  );
}

/**
 * JSONエクスポート。
 * 受け取りに成功したときだけ、本文を1つのJSONファイルとして保存させる。
 * エクスポートは保存名を返さないため、ユーザーIDとエクスポートの日付から保存名を決める。
 */
function ExportSection({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const exportData = useMutation({
    mutationFn: () => requestApi<{ exportedAt: string }>("/me/data-export"),
    onSuccess: (document) =>
      downloadFile(
        `points-export-${userId}-${document.exportedAt.slice(0, 10)}.json`,
        `${JSON.stringify(document, null, 2)}\n`,
        "application/json",
      ),
  });
  return (
    <ProfileSection title={messages.dataSettings.exportTitle}>
      {exportData.isSuccess && (
        // 出力するたびに案内を表示し直し、フォーカスを移す。
        <CompletionNotice key={exportData.submittedAt} title={messages.dataSettings.exported} />
      )}
      {exportData.isError && <ProblemMessage error={exportData.error} />}
      <Card>
        <p>{messages.dataSettings.exportDescription}</p>
        <div>
          <Button isPending={exportData.isPending} onPress={() => exportData.mutate()}>
            <Download aria-hidden="true" size={16} />
            {messages.dataSettings.export}
          </Button>
        </div>
      </Card>
    </ProfileSection>
  );
}

/**
 * 設定の復元。
 * ファイルを選ぶとサーバーが確認し、反映する計画・復元後の公式パッケージ・反映しない項目を示してから、本人の確定で保存する。
 * 設定の区画のうちOAuthクライアントは、サーバーが読まずに復元の対象から外す。
 * 確定は`Idempotency-Key`を付けて送り、確認した後に内容が変わっていたら確認し直す。
 */
function RestoreSection({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<RestoreFileError | null>(null);
  const [restored, setRestored] = useState<SettingsRestoreResult | null>(null);
  const operation = usePreviewCommit<RestoreRequest, SettingsRestorePreview, SettingsRestoreResult>(
    {
      userId,
      operationId: "restoreSettings",
      previewPath: "/me/settings-restores/preview",
      commitPath: "/me/settings-restores",
      onCompleted: setRestored,
    },
  );
  useUnsavedChanges(operation.request !== null, operation.cancel);

  /**
   * 選んだファイルを読み、設定の復元を確認する。
   */
  const select = async (files: FileList | null) => {
    const file = files?.[0];
    if (file === undefined) return;
    setFileName(file.name);
    setRestored(null);
    const request = await readRestoreFile(file);
    if (typeof request === "string") {
      setFileError(request);
      return;
    }
    setFileError(null);
    operation.start(request);
  };

  return (
    <ProfileSection title={messages.dataSettings.restoreTitle}>
      {restored !== null && (
        <CompletionNotice title={messages.dataSettings.restored}>
          <RestoreResults result={restored} />
        </CompletionNotice>
      )}
      {operation.commitError !== null && operation.request === null && (
        <ProblemMessage error={operation.commitError} />
      )}
      {operation.request === null ? (
        <>
          <p>{messages.dataSettings.restoreDescription}</p>
          <div className="grid justify-items-center gap-2.5 rounded-3xl border border-dashed border-border px-4 py-8 text-center">
            <FileTrigger acceptedFileTypes={[".json", "application/json"]} onSelect={select}>
              <Button variant="outline" isDisabled={operation.commit.isPending}>
                <FileUp aria-hidden="true" size={16} />
                {messages.dataSettings.chooseFile}
              </Button>
            </FileTrigger>
            {fileName !== null && (
              <p className="text-[13px] wrap-anywhere text-muted">
                {formatMessage(messages.dataSettings.selectedFile, { name: fileName })}
              </p>
            )}
          </div>
          {fileError !== null && <WarningNotice title={messages.dataSettings[fileError]} />}
        </>
      ) : (
        <RestoreConfirmation operation={operation} request={operation.request} />
      )}
    </ProfileSection>
  );
}

/**
 * 設定の復元の確認。
 */
function RestoreConfirmation({
  operation,
  request,
}: Readonly<{
  operation: PreviewCommit<RestoreRequest, SettingsRestorePreview, SettingsRestoreResult>;
  request: RestoreRequest;
}>) {
  const messages = useMessages();
  const { preview, commit } = operation;
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={commit.isPending} onPress={operation.cancel}>
            {messages.form.edit}
          </Button>
          <Button
            isDisabled={preview.data === undefined || preview.isPending}
            isPending={commit.isPending}
            onPress={operation.confirm}
          >
            {messages.form.commit}
          </Button>
        </>
      }
    >
      {operation.confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}
      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <ProblemMessage error={preview.error} />}
      {preview.data !== undefined && (
        <RestorePreviewView preview={preview.data} request={request} />
      )}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
    </ConfirmationPanel>
  );
}

/**
 * 設定の復元の確認の内容。
 * 反映する計画を順に、対象の種類・操作・ファイルの中の名前と位置・今のバージョンで表示する。
 * 復元後の公式パッケージの全登録と、反映しない項目も表示する。
 */
function RestorePreviewView({
  preview,
  request,
}: Readonly<{ preview: SettingsRestorePreview; request: RestoreRequest }>) {
  const messages = useMessages();
  const language = useLanguage();
  const registration = preview.pointPackageRegistration;
  const totalWeight = registration?.targets.reduce((sum, target) => sum + target.weight, 0) ?? 0;
  return (
    <>
      {preview.plan.length === 0 ? (
        <p className="text-muted">{messages.dataSettings.planEmpty}</p>
      ) : (
        <DataTable
          label={messages.dataSettings.plan}
          columns={[
            { label: messages.dataSettings.order, isWideOnly: true },
            { label: messages.dataSettings.target },
            { label: messages.dataSettings.action },
            { label: messages.dataSettings.sourcePath, isWideOnly: true },
            { label: messages.dataSettings.currentVersion, isNumber: true, isWideOnly: true },
          ]}
          rows={preview.plan.map((item) => ({
            key: item.order,
            cells: [
              item.order,
              messages.dataSettings.targetTypes[item.targetType],
              <Chip key="action" size="sm">
                {messages.dataSettings.actions[item.action]}
              </Chip>,
              <SourceItem key="sourcePath" request={request} sourcePath={item.sourcePath} />,
              item.currentVersion ?? "—",
            ],
            narrowDetail: (
              <div className="mt-0.5 text-[13px]">
                <SourceItem request={request} sourcePath={item.sourcePath} />
                {item.currentVersion !== null && (
                  <p className="text-muted">
                    {formatMessage(messages.common.labeledValue, {
                      label: messages.dataSettings.currentVersion,
                      value: item.currentVersion,
                    })}
                  </p>
                )}
              </div>
            ),
          }))}
        />
      )}
      {registration !== null && (
        <section className="flex flex-col gap-2.5">
          <h3 className="font-semibold">{messages.dataSettings.registration}</h3>
          <FieldList
            layout="summary"
            fields={[
              [
                messages.userProfile.autoDistribution,
                registration.enabled ? messages.userProfile.enabled : messages.userProfile.disabled,
              ],
              [
                registration.distributionBasis === "FIXED_AMOUNT"
                  ? messages.autoDistributionSettings.valueFixedAmount
                  : messages.autoDistributionSettings.valuePercent,
                registration.distributionValue === null ? null : (
                  <Amount key="value" value={registration.distributionValue} />
                ),
              ],
            ]}
          />
          {registration.targets.length > 0 && (
            <RowList label={messages.dataSettings.registrationTargets}>
              {registration.targets.map((target) => (
                <Row
                  key={target.pointPackageId ?? target.sourcePath}
                  end={
                    <span className="tabular-nums">
                      {formatShare(target.weight, totalWeight, language)}
                    </span>
                  }
                >
                  <span className="wrap-anywhere">
                    {target.pointPackageId === null
                      ? formatMessage(messages.common.labeledValue, {
                          label: messages.dataSettings.newPackage,
                          value:
                            target.sourcePath === null
                              ? ""
                              : (nameAtPath(request, target.sourcePath) ?? target.sourcePath),
                        })
                      : formatMessage(messages.targets.id, { id: target.pointPackageId })}
                  </span>
                </Row>
              ))}
            </RowList>
          )}
        </section>
      )}
      {preview.skipped.length > 0 && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.dataSettings.skipped}</Alert.Title>
            <Alert.Description>
              <ul>
                {preview.skipped.map((item) => (
                  <li key={item.sourcePath} className="wrap-anywhere">
                    {formatMessage(messages.common.labeledValue, {
                      label: item.sourcePath,
                      value: messages.dataSettings.skipCodes[item.code],
                    })}
                  </li>
                ))}
              </ul>
            </Alert.Description>
          </Alert.Content>
        </Alert>
      )}
    </>
  );
}

/**
 * 確定した設定の復元の結果。
 * 作成した評価軸・パッケージは、新しいIDを示す。
 */
function RestoreResults({ result }: Readonly<{ result: SettingsRestoreResult }>) {
  const messages = useMessages();
  return (
    <ul>
      {result.results.map((item) => (
        <li key={item.sourcePath}>
          {formatMessage(messages.common.labeledValue, {
            label: messages.dataSettings.targetTypes[item.targetType],
            value:
              item.action === "CREATE" && item.id !== null
                ? formatMessage(messages.common.nameWithId, {
                    name: messages.dataSettings.actions[item.action],
                    id: formatMessage(messages.common.labeledValue, {
                      label: messages.dataSettings.newId,
                      value: item.id,
                    }),
                  })
                : messages.dataSettings.actions[item.action],
          })}
        </li>
      ))}
    </ul>
  );
}
