import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import { formatDateTime } from "../../i18n/format";
import { useMessages } from "../../i18n/messages";
import { CopyButton } from "../copy-button";
import { CompletionNotice, FormActions } from "../confirmation-panel";
import { FieldList, PersonName, ProfileSection } from "../target-display";
import { useUnsavedChanges } from "../unsaved-changes";
import {
  CriterionChangesView,
  criterionChangesOf,
  CriterionFields,
  criterionFieldLabels,
  criterionFormOf,
  type CriterionFormInput,
  criterionFormSchema,
  type CriterionSettings,
  criterionSettingsOf,
} from "./criterion-form";
import { CautionNotice, FieldPanel } from "./target-fields";
import { TargetDeletion, TargetUpdateConfirmation, useTargetUpdate } from "./target-update";

/**
 * 評価軸の管理画面の設定のタブ。
 * 設定のフォーム・作成と更新の記録・完全削除を置く。
 * 設定は変えた項目だけを、変更前と変更後で確認してから、今の`version`を付けて部分更新する。
 * 停止・非公開・最小単位の変更は、影響を確認の中で示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../routes/criteria/$evaluationCriterionId/manage.test.tsx
 */
export function CriterionSettingsPanel({
  criterion,
}: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const path = `/evaluation-criteria/${encodeURIComponent(criterion.id)}`;
  return (
    <>
      <CriterionSettingsForm path={path} criterion={criterion} />
      <ProfileSection title={messages.manage.record}>
        <FieldPanel>
          <FieldList
            fields={[
              [messages.targets.criterionId, criterion.id],
              [messages.targets.createdAt, formatDateTime(criterion.createdAt)],
              [messages.targets.updatedAt, formatDateTime(criterion.updatedAt)],
              [messages.targets.version, String(criterion.version)],
              [
                messages.targets.updatedBy,
                <PersonName key="updatedBy" person={criterion.updatedBy} />,
              ],
              [
                messages.criterion.statusChangedBy,
                criterion.statusChangedBy === null ? (
                  messages.criterion.noStatusChange
                ) : (
                  <span key="statusChangedBy">
                    <PersonName person={criterion.statusChangedBy} />
                    {criterion.statusChangedAt !== null &&
                      ` ${formatDateTime(criterion.statusChangedAt)}`}
                  </span>
                ),
              ],
            ]}
          />
          <div>
            <CopyButton value={criterion.id} label={messages.copy.criterionId} />
          </div>
        </FieldPanel>
      </ProfileSection>
      <TargetDeletion path={path} expectedVersion={criterion.version} type="EVALUATION_CRITERION" />
    </>
  );
}

/**
 * 評価軸の設定のフォームと確認。
 * 保存したら、取得し直した今の設定をフォームの初期値にする。
 */
function CriterionSettingsForm({
  path,
  criterion,
}: Readonly<{ path: string; criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const current = criterionSettingsOf(criterion);
  const [hasNoChanges, setHasNoChanges] = useState(false);
  const form = useForm<CriterionFormInput, unknown, CriterionSettings>({
    resolver: valibotResolver(criterionFormSchema),
    // 保存や再取得で今の設定が変わったら、サーバーが正規化した今の値でフォームを作り直す。
    values: criterionFormOf(current),
  });
  const operation = useTargetUpdate<Partial<CriterionSettings>>({
    path,
    expectedVersion: criterion.version,
  });
  useUnsavedChanges(form.formState.isDirty || operation.changes !== null, () => {
    form.reset(criterionFormOf(current));
    operation.cancel();
  });

  if (operation.changes !== null) {
    const { changes } = operation;
    return (
      <TargetUpdateConfirmation operation={operation} fieldLabels={criterionFieldLabels(messages)}>
        <CriterionChangesView current={current} changes={changes} />
        {changes.status === "INACTIVE" && (
          <CautionNotice title={messages.criterionSettings.inactiveNotice} />
        )}
        {changes.isPublic === false && (
          <CautionNotice title={messages.criterionSettings.privateNotice} />
        )}
        {changes.minimumUnit !== undefined && (
          <CautionNotice title={messages.criterionSettings.minimumUnitNotice} />
        )}
      </TargetUpdateConfirmation>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          const changes = criterionChangesOf(current, values);
          setHasNoChanges(Object.keys(changes).length === 0);
          if (Object.keys(changes).length > 0) operation.start(changes);
        })(event)
      }
    >
      {operation.mutation.isSuccess && <CompletionNotice title={messages.manage.saved} />}
      {hasNoChanges && <output className="block">{messages.manage.noChanges}</output>}
      <CriterionFields control={form.control} />
      <FormActions>
        <Button type="submit">{messages.form.confirm}</Button>
      </FormActions>
    </form>
  );
}
