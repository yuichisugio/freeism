import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Modal, Spinner } from "@heroui/react";
import { createFileRoute, Link, linkOptions } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";

import type { PointPackageCsvPreview } from "../../../shared/contracts/csv-import";
import type { TargetRevision } from "../../../shared/contracts/managed-target";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
} from "../../components/confirmation-panel";
import { CsvChangeSummary, CsvImport } from "../../components/csv-import";
import { DataTable } from "../../components/data-table";
import { InputTabs } from "../../components/input-tabs";
import {
  PACKAGE_FORM_DEFAULTS,
  PackageComponentsView,
  PackageFields,
  packageFieldLabels,
  type PackageFormInput,
  packageFormSchema,
  type PackageSettings,
  PackageSettingsView,
} from "../../components/manage/package-form";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { SignInGate } from "../../components/sign-in-gate";
import { TargetBadges } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatMessage, useMessages } from "../../i18n/messages";
import { useCreateCommit } from "../../query/use-create-commit";

export const Route = createFileRoute("/package/new")({
  component: PackageCreatePage,
});

// --------------------------------------------------
// CSV

/**
 * パッケージのCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "operation",
  "pointPackageId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "relatedUrl",
  "components",
] as const;

/**
 * テンプレートの、新規の作成の初期値の行。
 * 停止中・非公開とし、名前と構成は空欄にする。
 */
const CSV_TEMPLATE_ROW = "SAVE,,,INACTIVE,false,,,,";

/**
 * パッケージのCSVの入力例。
 * 作成・更新・削除の各1行とする。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  'SAVE,,,INACTIVE,false,Dev team,,,"AXIS:criterion_1:1,PACKAGE:package_2:3"',
  'SAVE,package_1,2,ACTIVE,true,Public package,Description,https://example.com,"AXIS:criterion_1:1"',
  "DELETE,package_3,1,,,,,,",
].join("\n");

// --------------------------------------------------

/**
 * パッケージの作成の画面。
 * フォームで1件を作成し、CSVで作成・更新・削除をまとめて行う。
 * 作成したパッケージは、作成した本人を管理者とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./new.test.tsx
 */
function PackageCreatePage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.packageCreate}>
      {(user) => (
        <PageLayout
          width="narrow"
          title={messages.pageTitles.packageCreate}
          back={{
            link: linkOptions({ to: "/settings/managed" }),
            label: messages.pageTitles.managed,
          }}
        >
          <InputTabs
            userId={user.id}
            csvOperation="point-packages"
            form={<PackageCreateForm userId={user.id} />}
            csv={
              <CsvImport<PointPackageCsvPreview>
                userId={user.id}
                operation="point-packages"
                columns={CSV_COLUMNS.map((name) => ({
                  name,
                  description: messages.packageForm.csvColumns[name],
                }))}
                example={CSV_EXAMPLE}
                templateRows={[CSV_TEMPLATE_ROW]}
                renderSummary={(preview) => <CsvChangeSummary summary={preview.summary} />}
                renderRows={(preview) => <PackageCsvRows preview={preview} />}
              />
            }
          />
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * 1件のパッケージを作成するフォームと確認。
 * 作成が完了したら、入力を初期値へ戻し、作成したパッケージの管理画面への導線を示す。
 */
function PackageCreateForm({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const [created, setCreated] = useState<TargetRevision | null>(null);
  const form = useForm<PackageFormInput, unknown, PackageSettings>({
    resolver: valibotResolver(packageFormSchema),
    defaultValues: PACKAGE_FORM_DEFAULTS,
  });
  const operation = useCreateCommit<PackageSettings>({
    userId,
    operationId: "createPointPackage",
    path: "/point-packages",
    onCompleted: (result) => {
      setCreated(result);
      form.reset();
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });

  if (operation.request !== null) {
    return (
      <ConfirmationPanel
        actions={
          <>
            <Button
              variant="outline"
              isDisabled={operation.commit.isPending}
              onPress={operation.cancel}
            >
              {messages.form.edit}
            </Button>
            <Button isPending={operation.commit.isPending} onPress={operation.confirm}>
              {messages.form.commit}
            </Button>
          </>
        }
      >
        <PackageSettingsView settings={operation.request} />
        {operation.commit.error !== null && (
          <ProblemMessage
            error={operation.commit.error}
            fieldLabels={packageFieldLabels(messages, operation.request.components.length)}
          />
        )}
      </ConfirmationPanel>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setCreated(null);
          operation.start(values);
        })(event)
      }
    >
      {created !== null && (
        <CompletionNotice title={messages.packageForm.created}>
          <Link
            to="/package/$pointPackageId/manage"
            params={{ pointPackageId: created.id }}
            className="underline"
          >
            {messages.criterion.manage}
          </Link>
        </CompletionNotice>
      )}
      {operation.commit.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {/* 開き直して自動で再開した作成の失敗は、確認を開いていないため入力の上に示す。 */}
      {operation.commit.error !== null && <ProblemMessage error={operation.commit.error} />}
      <PackageFields control={form.control} />
      <FormActions>
        {/* 再開した作成が終わるまでは、新しい作成を始めさせない。 */}
        <Button type="submit" isDisabled={operation.commit.isPending}>
          {messages.form.confirm}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * パッケージのCSVの行ごとの確認の内容。
 * 作成・更新の行は、確定後の名前・利用状態・公開範囲と、全構成を開くダイアログを表示する。
 */
function PackageCsvRows({ preview }: Readonly<{ preview: PointPackageCsvPreview }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.csv.rows}
      columns={[
        { label: messages.csv.row, isNumber: true },
        { label: messages.manage.action },
        { label: messages.targets.packageId },
        { label: messages.criterionForm.name },
        { label: messages.targets.status },
        { label: messages.pointPackage.components },
      ]}
      rows={preview.rows.map((row) => ({
        key: row.row,
        cells: [
          row.row,
          messages.manage.actions[row.action],
          row.pointPackageId,
          row.name,
          row.action !== "DELETE" && (
            <span key="status" className="flex gap-1">
              <TargetBadges isPublic={row.isPublic} status={row.status} />
            </span>
          ),
          row.action !== "DELETE" && (
            <Modal key="components">
              <Button size="sm" variant="ghost">
                {formatMessage(messages.packageForm.showComponents, { row: row.row })}
              </Button>
              <Modal.Backdrop>
                <Modal.Container>
                  <Modal.Dialog>
                    <Modal.CloseTrigger aria-label={messages.common.close} />
                    <Modal.Header>
                      <Modal.Heading>{row.name}</Modal.Heading>
                    </Modal.Header>
                    <Modal.Body>
                      <PackageComponentsView
                        components={row.components.map((component) =>
                          component.type === "AXIS"
                            ? {
                                type: "AXIS",
                                evaluationCriterionId: component.id,
                                weight: component.weight,
                              }
                            : {
                                type: "PACKAGE",
                                pointPackageId: component.id,
                                weight: component.weight,
                              },
                        )}
                      />
                    </Modal.Body>
                  </Modal.Dialog>
                </Modal.Container>
              </Modal.Backdrop>
            </Modal>
          ),
        ],
      }))}
      isOneLine
    />
  );
}
