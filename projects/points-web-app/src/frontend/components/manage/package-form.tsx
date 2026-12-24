import { Button } from "@heroui/react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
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
import { formatPercent, formatShare } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import { RadioFormField, TextFormField } from "../form-fields";
import { Row, RowList } from "../row-list";
import { ShareBar } from "../share-bar";
import { ExternalLink, FieldList, ProfileSection } from "../target-display";
import { TargetMark } from "../target-mark";
import { relatedUrlTextOf, relatedUrlTextSchema } from "./related-urls";
import { FieldPair, FieldPanel, SettingChangesTable, VisibilityFormField } from "./target-fields";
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
    <div className="flex flex-col gap-7">
      <FieldPanel>
        <TextFormField
          control={control}
          name="name"
          label={messages.criterionForm.name}
          description={messages.criterionForm.nameDescription}
        />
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
        <FieldPair>
          <RadioFormField
            control={control}
            name="status"
            label={messages.targets.status}
            options={TARGET_STATUSES.map((value) => ({
              value,
              label: messages.criterionForm.statuses[value],
            }))}
          />
          <VisibilityFormField control={control} name="isPublic" />
        </FieldPair>
      </FieldPanel>
      <ComponentFields control={control} componentNames={componentNames} />
    </div>
  );
}

/**
 * 構成要素の入力欄の一覧。
 * 配列の順を表示順とし、追加・削除・上下の並べ替えができる。
 * 入力中の割合を、帯と百分率で示す。
 */
function ComponentFields({
  control,
  componentNames,
}: Readonly<{
  control: Control<PackageFormInput, unknown, PackageSettings>;
  componentNames?: ReadonlyMap<string, string>;
}>) {
  const messages = useMessages();
  const language = useLanguage();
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
  // 件を足した直後の描画では、入力の値がまだ件に追い付かないため、件の初期値を使う。
  const components = fields.map((field, index) => values[index] ?? field);
  const weights = components.map((component) =>
    /^[1-9]\d*$/.test(component.weight) ? Number(component.weight) : 0,
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  return (
    <ProfileSection
      title={messages.pointPackage.components}
      action={
        <Button
          ref={addButtonRef}
          size="sm"
          variant="ghost"
          isDisabled={fields.length >= POINT_PACKAGE_COMPONENT_LIMIT}
          onPress={() => append(NEW_COMPONENT)}
        >
          <Plus aria-hidden="true" />
          {messages.packageForm.addComponent}
        </Button>
      }
    >
      <p className="text-[13px] text-muted">{messages.packageForm.componentsDescription}</p>
      <ComponentShareBar
        components={components.map(({ targetId }, index) => ({
          id: targetId,
          weight: weights[index]!,
        }))}
      />
      <ol
        ref={listRef}
        className="divide-y divide-separator rounded-3xl border border-border bg-surface"
      >
        {fields.map((field, index) => {
          const { type, targetId } = components[index]!;
          const name = componentNames?.get(targetId);
          return (
            <li
              key={field.id}
              className="grid items-start gap-3 px-4 py-3 lg:grid-cols-[auto_auto_minmax(0,1fr)_7rem_auto]"
            >
              {/* 入力欄の名前の高さだけ下げ、入力欄と横にそろえる。 */}
              <span className="max-lg:hidden lg:mt-8">
                <TargetMark
                  type={type === "AXIS" ? "criterion" : "package"}
                  id={targetId}
                  name={name ?? targetId}
                  size="sm"
                />
              </span>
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
                description={name}
              />
              <TextFormField
                control={control}
                name={`components.${index}.weight`}
                label={label(messages.packageForm.componentWeight, index)}
                inputMode="numeric"
              />
              <div className="flex items-center justify-end gap-1 lg:mt-6">
                <span className="mr-auto min-w-20 font-semibold tabular-nums lg:text-right">
                  {totalWeight > 0 &&
                    formatPercent(String(weights[index]), String(totalWeight), language)}
                </span>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  data-move="up"
                  aria-label={label(messages.packageForm.moveUp, index)}
                  isDisabled={index === 0}
                  onPress={() => {
                    afterMove(index - 1, "up");
                    move(index, index - 1);
                  }}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  data-move="down"
                  aria-label={label(messages.packageForm.moveDown, index)}
                  isDisabled={index === fields.length - 1}
                  onPress={() => {
                    afterMove(index + 1, "down");
                    move(index, index + 1);
                  }}
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label={label(messages.packageForm.remove, index)}
                  onPress={() => {
                    afterRemove(index);
                    remove(index);
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {listError !== undefined && (
        <p role="alert" className="text-[13px] text-danger">
          {listError}
        </p>
      )}
    </ProfileSection>
  );
}

/**
 * 構成要素の割合の帯。
 * IDの入力前の要素は除き、同じIDを重ねた要素は1つにまとめる。
 */
function ComponentShareBar({
  components,
}: Readonly<{ components: readonly { id: string; weight: number }[] }>) {
  const weights = new Map<string, number>();
  for (const { id, weight } of components) {
    if (id !== "") weights.set(id, (weights.get(id) ?? 0) + weight);
  }
  if (weights.size === 0) return null;
  return <ShareBar items={[...weights].map(([id, weight]) => ({ id, weight }))} />;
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
    <>
      <ComponentShareBar
        components={components.map((component) => ({
          id: componentIdOf(component),
          weight: component.weight,
        }))}
      />
      <RowList>
        {components.map((component, index) => {
          const id = componentIdOf(component);
          const name = componentNames?.get(id);
          const typeText = messages.pointPackage.componentTypes[component.type];
          return (
            <Row
              // 同じIDを重ねた誤りもサーバーで示すため、並び順で区別する。
              // oxlint-disable-next-line react/no-array-index-key
              key={index}
              mark={
                <TargetMark
                  type={component.type === "AXIS" ? "criterion" : "package"}
                  id={id}
                  name={name ?? id}
                  size="sm"
                />
              }
              detail={
                name === undefined
                  ? typeText
                  : [typeText, formatMessage(messages.targets.id, { id })].join(
                      messages.common.listSeparator,
                    )
              }
              end={
                <span className="font-semibold tabular-nums">
                  {formatShare(component.weight, totalWeight, language)}
                </span>
              }
            >
              <span className="font-semibold wrap-anywhere">{name ?? id}</span>
            </Row>
          );
        })}
      </RowList>
    </>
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
        layout="summary"
        fields={PACKAGE_SETTING_KEYS.map((key) => [
          labels[key]!,
          settingValueOf(key, settings, messages),
        ])}
      />
      <PackageComponentsSection
        title={messages.pointPackage.components}
        components={settings.components}
      />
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
  const changedKeys = PACKAGE_SETTING_KEYS.filter((key) => key in changes);
  return (
    <>
      {changedKeys.length > 0 && (
        <SettingChangesTable
          changes={changedKeys.map((key) => ({
            label: labels[key]!,
            before: settingValueOf(key, current, messages),
            after: settingValueOf(key, next, messages),
          }))}
        />
      )}
      {"components" in changes && (
        <FieldPair>
          <PackageComponentsSection
            title={messages.packageForm.componentsBefore}
            components={current.components}
            componentNames={componentNames}
          />
          <PackageComponentsSection
            title={messages.packageForm.componentsAfter}
            components={next.components}
            componentNames={componentNames}
          />
        </FieldPair>
      )}
    </>
  );
}

/**
 * 見出しを付けた、パッケージの構成の確認。
 */
function PackageComponentsSection({
  title,
  ...view
}: Readonly<{ title: string } & ComponentProps<typeof PackageComponentsView>>) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <h3 className="font-semibold">{title}</h3>
      <PackageComponentsView {...view} />
    </div>
  );
}
