import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";

import type { PointPackageDetail } from "../../../shared/contracts/point-package";
import { displayTargetName } from "../../i18n/display-names";
import { formatDateTime } from "../../i18n/format";
import { useMessages } from "../../i18n/messages";
import { CopyButton } from "../copy-button";
import { CompletionNotice } from "../confirmation-panel";
import { FieldList, PersonName, ProfileSection } from "../target-display";
import { useUnsavedChanges } from "../unsaved-changes";
import {
  PackageChangesView,
  packageChangesOf,
  PackageFields,
  packageFieldLabels,
  packageFormOf,
  type PackageFormInput,
  packageFormSchema,
  type PackageSettings,
  packageSettingsOf,
} from "./package-form";
import { TargetDeletion, TargetUpdateConfirmation, useTargetUpdate } from "./target-update";

/**
 * パッケージの管理画面の設定のタブ。
 * 作成・更新の記録と、設定・構成のフォーム・完全削除を置く。
 * 構成要素の名前は、管理者の取得が返す名前とし、匿名表示の要素は表示言語の匿名名で示す。
 * 設定は変えた項目だけを、構成は変われば全構成を、変更前と変更後で確認してから今の`version`を付けて更新する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ../../routes/package/$pointPackageId/manage.test.tsx
 */
export function PackageSettingsPanel({
  pointPackage,
}: Readonly<{ pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  const path = `/point-packages/${encodeURIComponent(pointPackage.id)}`;
  return (
    <>
      <ProfileSection title={messages.manage.record}>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton value={pointPackage.id} label={messages.copy.packageId} />
          {pointPackage.isPublic && (
            <Link
              to="/package/$pointPackageId"
              params={{ pointPackageId: pointPackage.id }}
              className="text-sm underline"
            >
              {messages.manage.viewProfile}
            </Link>
          )}
        </div>
        <FieldList
          fields={[
            [messages.targets.packageId, pointPackage.id],
            [messages.targets.createdAt, formatDateTime(pointPackage.createdAt)],
            [messages.targets.updatedAt, formatDateTime(pointPackage.updatedAt)],
            [messages.targets.version, String(pointPackage.version)],
            [
              messages.targets.updatedBy,
              <PersonName key="updatedBy" person={pointPackage.updatedBy} />,
            ],
          ]}
        />
      </ProfileSection>
      <ProfileSection title={messages.manage.settings}>
        <PackageSettingsForm path={path} pointPackage={pointPackage} />
      </ProfileSection>
      <ProfileSection title={messages.targetDeletion.title}>
        <TargetDeletion path={path} expectedVersion={pointPackage.version} type="POINT_PACKAGE" />
      </ProfileSection>
    </>
  );
}

/**
 * パッケージの設定と構成のフォームと確認。
 * 保存したら、取得し直した今の設定と構成をフォームの初期値にする。
 */
function PackageSettingsForm({
  path,
  pointPackage,
}: Readonly<{ path: string; pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  const current = packageSettingsOf(pointPackage);
  const componentNames = new Map(
    pointPackage.components.flatMap((component) => {
      const id = component.evaluationCriterionId ?? component.pointPackageId;
      return id === undefined ? [] : [[id, displayTargetName(component, messages)] as const];
    }),
  );
  const [hasNoChanges, setHasNoChanges] = useState(false);
  const [next, setNext] = useState<PackageSettings | null>(null);
  const form = useForm<PackageFormInput, unknown, PackageSettings>({
    resolver: valibotResolver(packageFormSchema),
    // 保存や再取得で今の設定が変わったら、サーバーが正規化した今の値でフォームを作り直す。
    values: packageFormOf(current),
  });
  const operation = useTargetUpdate<Partial<PackageSettings>>({
    path,
    expectedVersion: pointPackage.version,
  });
  useUnsavedChanges(form.formState.isDirty || operation.changes !== null, () => {
    form.reset(packageFormOf(current));
    operation.cancel();
  });

  if (operation.changes !== null && next !== null) {
    const { changes } = operation;
    return (
      <TargetUpdateConfirmation
        operation={operation}
        fieldLabels={packageFieldLabels(messages, next.components.length)}
      >
        <PackageChangesView
          current={current}
          next={next}
          changes={changes}
          componentNames={componentNames}
        />
        {changes.status === "INACTIVE" && (
          <p className="text-sm">{messages.packageSettings.inactiveNotice}</p>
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
          const changes = packageChangesOf(current, values);
          setHasNoChanges(Object.keys(changes).length === 0);
          if (Object.keys(changes).length === 0) return;
          setNext(values);
          operation.start(changes);
        })(event)
      }
    >
      {operation.mutation.isSuccess && <CompletionNotice title={messages.manage.saved} />}
      {hasNoChanges && <output className="block text-sm">{messages.manage.noChanges}</output>}
      <PackageFields control={form.control} componentNames={componentNames} />
      <div>
        <Button type="submit">{messages.form.confirm}</Button>
      </div>
    </form>
  );
}
