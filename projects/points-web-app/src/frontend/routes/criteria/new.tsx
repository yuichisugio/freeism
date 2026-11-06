import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";

import type { EvaluationCriterionCsvPreview } from "../../../shared/contracts/csv-import";
import type { TargetRevision } from "../../../shared/contracts/managed-target";
import { CompletionNotice, ConfirmationPanel } from "../../components/confirmation-panel";
import { CsvChangeSummary, CsvImport } from "../../components/csv-import";
import {
  CRITERION_FORM_DEFAULTS,
  CriterionFields,
  criterionFieldLabels,
  type CriterionFormInput,
  type CriterionSettings,
  CriterionSettingsView,
  criterionFormSchema,
} from "../../components/manage/criterion-form";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { SignInGate } from "../../components/sign-in-gate";
import { ProfileSection, TargetBadges } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { useMessages } from "../../i18n/messages";
import { useCreateCommit } from "../../query/use-create-commit";

export const Route = createFileRoute("/criteria/new")({
  component: CriterionCreatePage,
});

// --------------------------------------------------
// CSV

/**
 * 評価軸のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "operation",
  "evaluationCriterionId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "minimumUnit",
  "transferEnabled",
  "exchangeEnabled",
  "buyNowEnabled",
  "autoDistributionMode",
  "relatedUrl",
] as const;

/**
 * テンプレートの、新規の作成の初期値の行。
 * 停止中・非公開、譲渡・交換・即決価格は許可、本人の取り分から配る方式、最小単位1とし、名前と説明は空欄にする。
 */
const CSV_TEMPLATE_ROW = "SAVE,,,INACTIVE,false,,,1,true,true,true,OWN_SHARE,";

/**
 * 評価軸のCSVの入力例。
 * 作成・関連URLの全削除を伴う更新・削除の各1行とする。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  'SAVE,,,INACTIVE,false,Translation,Contributions to translation,1,true,true,true,OWN_SHARE,"https://example.com/a,https://example.com/b"',
  "SAVE,criterion_1,3,ACTIVE,true,,,,,,,,[]",
  "DELETE,criterion_2,1,,,,,,,,,,",
].join("\n");

// --------------------------------------------------

/**
 * 評価軸の作成の画面。
 * フォームで1件を作成し、CSVで作成・更新・削除をまとめて行う。
 * 作成した評価軸は、作成した本人を管理者とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ./new.test.tsx
 */
function CriterionCreatePage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.criterionCreate}>
      {(user) => (
        <PageLayout title={messages.pageTitles.criterionCreate}>
          <CriterionCreateForm userId={user.id} />
          <ProfileSection title={messages.criterionForm.csvTitle}>
            <CsvImport<EvaluationCriterionCsvPreview>
              userId={user.id}
              operation="evaluation-criteria"
              columns={CSV_COLUMNS.map((name) => ({
                name,
                description: messages.criterionForm.csvColumns[name],
              }))}
              example={CSV_EXAMPLE}
              templateRows={[CSV_TEMPLATE_ROW]}
              renderSummary={(preview) => <CsvChangeSummary summary={preview.summary} />}
              renderRows={(preview) => <CriterionCsvRows preview={preview} />}
            />
          </ProfileSection>
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * 1件の評価軸を作成するフォームと確認。
 * 作成が完了したら、入力を初期値へ戻し、作成した評価軸の管理画面への導線を示す。
 */
function CriterionCreateForm({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const [created, setCreated] = useState<TargetRevision | null>(null);
  const form = useForm<CriterionFormInput, unknown, CriterionSettings>({
    resolver: valibotResolver(criterionFormSchema),
    defaultValues: CRITERION_FORM_DEFAULTS,
  });
  const operation = useCreateCommit<CriterionSettings>({
    userId,
    operationId: "createEvaluationCriterion",
    path: "/evaluation-criteria",
    onCompleted: (result) => {
      setCreated(result);
      form.reset();
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });

  return (
    <ProfileSection title={messages.criterionForm.formTitle}>
      {operation.request !== null ? (
        <ConfirmationPanel
          actions={
            <>
              <Button
                variant="secondary"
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
          <CriterionSettingsView settings={operation.request} />
          {operation.commit.error !== null && (
            <ProblemMessage
              error={operation.commit.error}
              fieldLabels={criterionFieldLabels(messages)}
            />
          )}
        </ConfirmationPanel>
      ) : (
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
            <CompletionNotice title={messages.criterionForm.created}>
              <Link
                to="/criteria/$evaluationCriterionId/manage"
                params={{ evaluationCriterionId: created.id }}
                className="underline"
              >
                {messages.criterion.manage}
              </Link>
            </CompletionNotice>
          )}
          {operation.commit.isPending && <Spinner aria-label={messages.loadState.loading} />}
          {/* 開き直して自動で再開した作成の失敗は、確認を開いていないため入力の上に示す。 */}
          {operation.commit.error !== null && <ProblemMessage error={operation.commit.error} />}
          <CriterionFields control={form.control} />
          <div>
            {/* 再開した作成が終わるまでは、新しい作成を始めさせない。 */}
            <Button type="submit" isDisabled={operation.commit.isPending}>
              {messages.form.confirm}
            </Button>
          </div>
        </form>
      )}
    </ProfileSection>
  );
}

/**
 * 評価軸のCSVの行ごとの確認の内容。
 * 作成・更新の行は確定後の名前・利用状態・公開範囲を、削除の行は対象の名前を表示する。
 */
function CriterionCsvRows({ preview }: Readonly<{ preview: EvaluationCriterionCsvPreview }>) {
  const messages = useMessages();
  return (
    <table aria-label={messages.csv.rows} className="w-full text-left text-sm">
      <thead>
        <tr>
          <th scope="col">{messages.csv.row}</th>
          <th scope="col">{messages.manage.action}</th>
          <th scope="col">{messages.targets.criterionId}</th>
          <th scope="col">{messages.criterionForm.name}</th>
          <th scope="col">{messages.targets.status}</th>
        </tr>
      </thead>
      <tbody>
        {preview.rows.map((row) => (
          <tr key={row.row}>
            <td>{row.row}</td>
            <td>{messages.manage.actions[row.action]}</td>
            <td>{row.evaluationCriterionId ?? ""}</td>
            <td>{row.name}</td>
            <td>
              {row.action !== "DELETE" && (
                <TargetBadges isPublic={row.isPublic} status={row.status} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
