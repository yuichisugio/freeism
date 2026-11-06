import { Button } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { type Control, useFieldArray, useFormState, useWatch } from "react-hook-form";
import * as v from "valibot";

import { TARGET_STATUSES, type PointPackageDetail } from "../../../shared/contracts/point-package";
import { idSchema } from "../../../shared/schemas/common";
import {
  POINT_PACKAGE_COMPONENT_LIMIT,
  pointPackageDescriptionTextSchema,
  pointPackageNameSchema,
} from "../../../shared/schemas/managed-target";
import { formErrorText } from "../../i18n/field-errors";
import { formatShare } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import { RadioFormField, SwitchFormField, TextFormField } from "../form-fields";
import { ExternalLink, FieldList } from "../target-display";
import { relatedUrlTextOf, relatedUrlTextSchema } from "./related-urls";
import { useListFocus } from "./use-list-focus";

/**
 * パッケージの作成と管理画面の設定で共通に使う、パッケージの設定と構成のフォーム。
 * 入力はサーバーと共通の名前・説明・関連URLの定義で検証し、作成の本文と同じ形にする。
 * 構成要素の重複・存在・循環・展開の上限は、確定でサーバーが検証し、何件目の構成要素かで示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ../../routes/package/new.test.tsx
 */

// --------------------------------------------------
// 入力の形と検証

/**
 * 構成要素の種類。
 */
const COMPONENT_TYPES = ["AXIS", "PACKAGE"] as const;

/**
 * 構成要素の割合が1以上の整数でない誤りのコード。
 */
const COMPONENT_WEIGHT_INVALID_CODE = "COMPONENT_WEIGHT_INVALID";

/**
 * 構成要素の1件の入力。
 * 評価軸・パッケージのIDは`targetId`とし、React Hook Formの`useFieldArray`が行の区別に使う`id`と分ける。
 * 割合は文字列で受け取り、1以上の安全整数へ変える。
 */
const componentFormSchema = v.pipe(
  v.object({
    type: v.picklist(COMPONENT_TYPES),
    targetId: idSchema,
    weight: v.pipe(
      v.string(),
      v.regex(/^[1-9]\d*$/, COMPONENT_WEIGHT_INVALID_CODE),
      v.transform(Number),
      v.safeInteger(COMPONENT_WEIGHT_INVALID_CODE),
    ),
  }),
  v.transform((component) =>
    component.type === "AXIS"
      ? {
          type: "AXIS" as const,
          evaluationCriterionId: component.targetId,
          weight: component.weight,
        }
      : { type: "PACKAGE" as const, pointPackageId: component.targetId, weight: component.weight },
  ),
);

/**
 * パッケージの設定と構成のフォームの検証。
 * 説明の空欄は`null`とし、構成は1〜1,000件の配列の順を表示順とする。
 */
export const packageFormSchema = v.object({
  name: pointPackageNameSchema,
  description: v.pipe(
    pointPackageDescriptionTextSchema,
    v.transform((description) => (description === "" ? null : description)),
  ),
  relatedUrl: relatedUrlTextSchema,
  status: v.picklist(TARGET_STATUSES),
  isPublic: v.boolean(),
  components: v.pipe(
    v.array(componentFormSchema),
    v.minLength(1),
    v.maxLength(POINT_PACKAGE_COMPONENT_LIMIT),
  ),
});

/**
 * パッケージのフォームの入力の値。
 */
export type PackageFormInput = v.InferInput<typeof packageFormSchema>;

/**
 * パッケージのフォームの検証した値。
 * 作成の本文と同じ形とする。
 */
export type PackageSettings = v.InferOutput<typeof packageFormSchema>;

/**
 * パッケージの構成要素の1件。
 */
type PackageComponent = PackageSettings["components"][number];

/**
 * 構成要素の入力の1件。
 */
type ComponentInput = PackageFormInput["components"][number];

/**
 * 追加した構成要素の初期値。
 */
const NEW_COMPONENT: ComponentInput = { type: "AXIS", targetId: "", weight: "1" };

/**
 * 作成のフォームの初期値。
 * 停止中・非公開とし、構成要素の入力欄を1件置く。
 */
export const PACKAGE_FORM_DEFAULTS: PackageFormInput = {
  name: "",
  description: "",
  relatedUrl: "",
  status: "INACTIVE",
  isPublic: false,
  components: [NEW_COMPONENT],
};

/**
 * 構成要素の評価軸・パッケージのID。
 */
function componentIdOf(component: PackageComponent): string {
  return component.type === "AXIS" ? component.evaluationCriterionId : component.pointPackageId;
}

/**
 * パッケージの詳細から、今の設定と構成を返す。
 * 管理者の取得は、匿名表示の構成要素にもIDを返す。
 */
export function packageSettingsOf(detail: PointPackageDetail): PackageSettings {
  return {
    name: detail.name,
    description: detail.description,
    relatedUrl: detail.relatedUrl,
    status: detail.status,
    isPublic: detail.isPublic,
    components: detail.components.map((component) =>
      component.type === "AXIS"
        ? {
            type: "AXIS",
            evaluationCriterionId: component.evaluationCriterionId ?? "",
            weight: component.weight,
          }
        : {
            type: "PACKAGE",
            pointPackageId: component.pointPackageId ?? "",
            weight: component.weight,
          },
    ),
  };
}

/**
 * 今の設定と構成を、フォームの入力の値にする。
 */
export function packageFormOf(settings: PackageSettings): PackageFormInput {
  return {
    ...settings,
    description: settings.description ?? "",
    relatedUrl: relatedUrlTextOf(settings.relatedUrl),
    components: settings.components.map((component) => ({
      type: component.type,
      targetId: componentIdOf(component),
      weight: String(component.weight),
    })),
  };
}

/**
 * パッケージの設定の項目名。
 * 確認の表示の順とし、構成は別に示す。
 */
const PACKAGE_SETTING_KEYS = ["name", "description", "relatedUrl", "status", "isPublic"] as const;

/**
 * 今の設定と入力した設定を比べ、変わった項目だけを返す。
 * 構成は、全構成を置き換えるため、1件でも変われば全体を返す。
 */
export function packageChangesOf(
  current: PackageSettings,
  next: PackageSettings,
): Partial<PackageSettings> {
  return Object.fromEntries(
    [...PACKAGE_SETTING_KEYS, "components" as const]
      .filter((key) => JSON.stringify(current[key]) !== JSON.stringify(next[key]))
      .map((key) => [key, next[key]]),
  );
}

// --------------------------------------------------
// 入力欄

/**
 * パッケージの設定と構成の入力欄。
 * `componentNames`には、今の構成要素の名前をIDから引けるように渡し、入力欄の下に示す。
 */
export function PackageFields({
  control,
  componentNames,
}: Readonly<{
  control: Control<PackageFormInput, unknown, PackageSettings>;
  componentNames?: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  return (
    <>
      <TextFormField control={control} name="name" label={messages.criterionForm.name} />
      <TextFormField
        control={control}
        name="description"
        label={messages.targets.description}
        description={messages.packageForm.descriptionDescription}
        multiline
      />
      <TextFormField
        control={control}
        name="relatedUrl"
        label={messages.targets.relatedUrl}
        description={messages.criterionForm.relatedUrlDescription}
        multiline
      />
      <RadioFormField
        control={control}
        name="status"
        label={messages.targets.status}
        options={TARGET_STATUSES.map((value) => ({
          value,
          label: messages.criterionForm.statuses[value],
        }))}
      />
      <SwitchFormField control={control} name="isPublic" label={messages.criterionForm.isPublic} />
      <ComponentFields control={control} componentNames={componentNames} />
    </>
  );
}

/**
 * 構成要素の入力欄の一覧。
 * 配列の順を表示順とし、追加・削除・上下の並べ替えができる。
 */
function ComponentFields({
  control,
  componentNames,
}: Readonly<{
  control: Control<PackageFormInput, unknown, PackageSettings>;
  componentNames?: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  const { fields, append, remove, move } = useFieldArray({ control, name: "components" });
  const { listRef, addButtonRef, afterRemove, afterMove } = useListFocus();
  const values = useWatch({ control, name: "components" });
  const { errors } = useFormState({ control, name: "components" });
  // 件数の誤りは、配列全体の誤り（`root`か配列そのもの）として受け取る。
  const listIssue = errors.components?.root ?? errors.components;
  const listError =
    listIssue?.message === undefined
      ? undefined
      : formErrorText({ type: String(listIssue.type), message: listIssue.message }, messages);
  const label = (template: string, index: number) => formatMessage(template, { index: index + 1 });
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="font-bold">{messages.pointPackage.components}</legend>
      <p className="text-sm text-muted">{messages.packageForm.componentsDescription}</p>
      <ol ref={listRef} className="flex flex-col gap-4">
        {fields.map((field, index) => (
          <li key={field.id} className="flex flex-col gap-2 rounded border border-separator p-3">
            <RadioFormField
              control={control}
              name={`components.${index}.type`}
              label={label(messages.packageForm.componentType, index)}
              options={COMPONENT_TYPES.map((value) => ({
                value,
                label: messages.pointPackage.componentTypes[value],
              }))}
            />
            <TextFormField
              control={control}
              name={`components.${index}.targetId`}
              label={label(messages.packageForm.componentId, index)}
              description={componentNames?.get(values[index]?.targetId ?? "")}
            />
            <TextFormField
              control={control}
              name={`components.${index}.weight`}
              label={label(messages.packageForm.componentWeight, index)}
              inputMode="numeric"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="tertiary"
                data-move="up"
                isDisabled={index === 0}
                onPress={() => {
                  afterMove(index - 1, "up");
                  move(index, index - 1);
                }}
              >
                <ArrowUp aria-hidden="true" size={16} />
                {label(messages.packageForm.moveUp, index)}
              </Button>
              <Button
                size="sm"
                variant="tertiary"
                data-move="down"
                isDisabled={index === fields.length - 1}
                onPress={() => {
                  afterMove(index + 1, "down");
                  move(index, index + 1);
                }}
              >
                <ArrowDown aria-hidden="true" size={16} />
                {label(messages.packageForm.moveDown, index)}
              </Button>
              <Button
                size="sm"
                variant="danger-soft"
                onPress={() => {
                  afterRemove(index);
                  remove(index);
                }}
              >
                <Trash2 aria-hidden="true" size={16} />
                {label(messages.packageForm.remove, index)}
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {listError !== undefined && (
        <p role="alert" className="text-sm text-danger">
          {listError}
        </p>
      )}
      <div>
        <Button
          ref={addButtonRef}
          variant="secondary"
          isDisabled={fields.length >= POINT_PACKAGE_COMPONENT_LIMIT}
          onPress={() => append(NEW_COMPONENT)}
        >
          <Plus aria-hidden="true" size={16} />
          {messages.packageForm.addComponent}
        </Button>
      </div>
    </fieldset>
  );
}

// --------------------------------------------------
// 確認の表示

/**
 * パッケージの設定と構成の項目の見出し。
 * APIの入力エラーの項目名も、この見出しで示し、構成要素は何件目かで示す。
 */
export function packageFieldLabels(
  messages: Messages,
  componentCount: number,
): Record<string, string> {
  const labels: Record<string, string> = {
    name: messages.criterionForm.name,
    description: messages.targets.description,
    relatedUrl: messages.targets.relatedUrl,
    status: messages.targets.status,
    isPublic: messages.criterionForm.visibility,
    components: messages.pointPackage.components,
  };
  for (let index = 0; index < componentCount; index += 1) {
    const values = { index: index + 1 };
    const id = formatMessage(messages.packageForm.componentId, values);
    labels[`components.${index}.evaluationCriterionId`] = id;
    labels[`components.${index}.pointPackageId`] = id;
    labels[`components.${index}.weight`] = formatMessage(
      messages.packageForm.componentWeight,
      values,
    );
  }
  return labels;
}

/**
 * パッケージの設定の1項目の値の表示。
 */
function settingValueOf(
  key: (typeof PACKAGE_SETTING_KEYS)[number],
  settings: PackageSettings,
  messages: Messages,
): ReactNode {
  switch (key) {
    case "relatedUrl":
      return settings.relatedUrl.length === 0 ? (
        messages.criterionForm.none
      ) : (
        <ul>
          {settings.relatedUrl.map((url) => (
            <li key={url}>
              <ExternalLink href={url} />
            </li>
          ))}
        </ul>
      );
    case "status":
      return messages.criterionForm.statuses[settings.status];
    case "isPublic":
      return settings.isPublic ? messages.criterionForm.public : messages.criterionForm.private;
    case "description":
      return settings.description === null ? (
        messages.criterionForm.none
      ) : (
        <span className="whitespace-pre-wrap">{settings.description}</span>
      );
    default:
      return settings.name;
  }
}

/**
 * パッケージの構成の確認。
 * 種類・ID・今の名前（分かる場合）・全構成に対する割合を、表示順に示す。
 */
export function PackageComponentsView({
  components,
  componentNames,
}: Readonly<{
  components: readonly PackageComponent[];
  componentNames?: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  const language = useLanguage();
  const totalWeight = components.reduce((sum, component) => sum + component.weight, 0);
  return (
    <ol className="divide-y divide-separator text-sm">
      {components.map((component, index) => {
        const id = componentIdOf(component);
        return (
          // 同じIDを重ねた誤りもサーバーで示すため、並び順で区別する。
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className="flex flex-wrap items-center gap-2 py-2">
            <span className="text-muted">
              {messages.pointPackage.componentTypes[component.type]}
            </span>
            <span>{componentNames?.get(id) ?? id}</span>
            <span className="text-xs text-muted">{formatMessage(messages.targets.id, { id })}</span>
            <span className="ml-auto">{formatShare(component.weight, totalWeight, language)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * 作成するパッケージの全設定と全構成の確認。
 */
export function PackageSettingsView({ settings }: Readonly<{ settings: PackageSettings }>) {
  const messages = useMessages();
  const labels = packageFieldLabels(messages, 0);
  return (
    <>
      <FieldList
        fields={PACKAGE_SETTING_KEYS.map((key) => [
          labels[key]!,
          settingValueOf(key, settings, messages),
        ])}
      />
      <h4 className="text-sm font-bold">{messages.pointPackage.components}</h4>
      <PackageComponentsView components={settings.components} />
    </>
  );
}

/**
 * 更新するパッケージの、変わる項目の変更前と変更後の確認。
 * 構成が変わる場合は、変更前と変更後の全構成を並べる。
 */
export function PackageChangesView({
  current,
  next,
  changes,
  componentNames,
}: Readonly<{
  current: PackageSettings;
  next: PackageSettings;
  changes: Partial<PackageSettings>;
  componentNames: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  const labels = packageFieldLabels(messages, 0);
  return (
    <>
      <FieldList
        fields={PACKAGE_SETTING_KEYS.filter((key) => key in changes).map((key) => [
          labels[key]!,
          <span key={key} className="flex flex-col gap-1">
            <span>
              <span className="text-xs text-muted">{messages.manage.before}</span>
              {settingValueOf(key, current, messages)}
            </span>
            <span>
              <span className="text-xs text-muted">{messages.manage.after}</span>
              {settingValueOf(key, next, messages)}
            </span>
          </span>,
        ])}
      />
      {"components" in changes && (
        <>
          <h4 className="text-sm font-bold">{messages.packageForm.componentsBefore}</h4>
          <PackageComponentsView components={current.components} componentNames={componentNames} />
          <h4 className="text-sm font-bold">{messages.packageForm.componentsAfter}</h4>
          <PackageComponentsView components={next.components} componentNames={componentNames} />
        </>
      )}
    </>
  );
}
