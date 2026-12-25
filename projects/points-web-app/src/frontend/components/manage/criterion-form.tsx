import type { ReactNode } from "react";
import type { Control } from "react-hook-form";
import * as v from "valibot";

import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import { TARGET_STATUSES } from "../../../shared/contracts/point-package";
import { positiveAmountTextSchema } from "../../../shared/schemas/common";
import {
  evaluationCriterionDescriptionSchema,
  evaluationCriterionNameSchema,
} from "../../../shared/schemas/managed-target";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { type Messages, useMessages } from "../../i18n/messages";
import { RadioFormField, SwitchFormField, TextFormField } from "../form-fields";
import { SwitchList } from "../row-list";
import { ExternalLink, FieldList } from "../target-display";
import { relatedUrlTextOf, relatedUrlTextSchema } from "./related-urls";
import { FieldPair, FieldPanel, SettingChangesTable, VisibilityFormField } from "./target-fields";

/**
 * 評価軸の作成と管理画面の設定で共通に使う、評価軸の設定のフォーム。
 * 入力はサーバーと共通の名前・説明・関連URL・金額の定義で検証し、作成の本文と同じ形にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../routes/criteria/new.test.tsx
 */

// --------------------------------------------------
// 入力の形と検証

/**
 * 自動分配方式。
 */
const AUTO_DISTRIBUTION_MODES = ["OWN_SHARE", "ADDITIONAL_ISSUANCE"] as const;

/**
 * 評価軸の設定のフォームの検証。
 * 関連URLは1行に1つの入力を一覧にし、最小単位は正の金額の文字列とする。
 */
export const criterionFormSchema = v.object({
  name: evaluationCriterionNameSchema,
  description: evaluationCriterionDescriptionSchema,
  relatedUrl: relatedUrlTextSchema,
  status: v.picklist(TARGET_STATUSES),
  isPublic: v.boolean(),
  transferEnabled: v.boolean(),
  exchangeEnabled: v.boolean(),
  buyNowEnabled: v.boolean(),
  autoDistributionMode: v.picklist(AUTO_DISTRIBUTION_MODES),
  minimumUnit: positiveAmountTextSchema,
});

/**
 * 評価軸の設定のフォームの入力の値。
 */
export type CriterionFormInput = v.InferInput<typeof criterionFormSchema>;

/**
 * 評価軸の設定のフォームの検証した値。
 * 作成の本文と同じ形とする。
 */
export type CriterionSettings = v.InferOutput<typeof criterionFormSchema>;

/**
 * 評価軸の設定の項目名。
 * 確認の表示の順とする。
 */
type CriterionSettingKey = keyof CriterionSettings;

/**
 * 評価軸の設定の項目の、確認の表示の順。
 */
const CRITERION_SETTING_KEYS: readonly CriterionSettingKey[] = [
  "name",
  "description",
  "relatedUrl",
  "status",
  "isPublic",
  "transferEnabled",
  "exchangeEnabled",
  "buyNowEnabled",
  "autoDistributionMode",
  "minimumUnit",
];

/**
 * 作成のフォームの初期値。
 * 作成の初期値（停止中・非公開・譲渡と交換と即決価格は許可・本人の取り分から配る方式・最小単位1）とする。
 */
export const CRITERION_FORM_DEFAULTS: CriterionFormInput = {
  name: "",
  description: "",
  relatedUrl: "",
  status: "INACTIVE",
  isPublic: false,
  transferEnabled: true,
  exchangeEnabled: true,
  buyNowEnabled: true,
  autoDistributionMode: "OWN_SHARE",
  minimumUnit: "1",
};

/**
 * 評価軸の詳細から、今の設定を返す。
 */
export function criterionSettingsOf(detail: EvaluationCriterionDetail): CriterionSettings {
  return {
    name: detail.name,
    description: detail.description,
    relatedUrl: detail.relatedUrl,
    status: detail.status,
    isPublic: detail.isPublic,
    transferEnabled: detail.transferEnabled,
    exchangeEnabled: detail.exchangeEnabled,
    buyNowEnabled: detail.buyNowEnabled,
    autoDistributionMode: detail.autoDistributionMode,
    minimumUnit: detail.minimumUnit,
  };
}

/**
 * 今の設定を、フォームの入力の値にする。
 */
export function criterionFormOf(settings: CriterionSettings): CriterionFormInput {
  return { ...settings, relatedUrl: relatedUrlTextOf(settings.relatedUrl) };
}

/**
 * 今の設定と入力した設定を比べ、変わった項目だけを返す。
 * 関連URLは一覧全体を比べる。
 */
export function criterionChangesOf(
  current: CriterionSettings,
  next: CriterionSettings,
): Partial<CriterionSettings> {
  return Object.fromEntries(
    CRITERION_SETTING_KEYS.filter(
      (key) => JSON.stringify(current[key]) !== JSON.stringify(next[key]),
    ).map((key) => [key, next[key]]),
  );
}

// --------------------------------------------------
// 入力欄

/**
 * 評価軸の設定の入力欄。
 */
export function CriterionFields({
  control,
}: Readonly<{ control: Control<CriterionFormInput, unknown, CriterionSettings> }>) {
  const messages = useMessages();
  return (
    <div className="flex flex-col gap-3">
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
          description={messages.criterionForm.descriptionDescription}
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
      <SwitchList>
        <SwitchFormField
          control={control}
          name="transferEnabled"
          label={messages.criterionForm.transferEnabled}
        />
        <SwitchFormField
          control={control}
          name="exchangeEnabled"
          label={messages.criterionForm.exchangeEnabled}
        />
        <SwitchFormField
          control={control}
          name="buyNowEnabled"
          label={messages.criterionForm.buyNowEnabled}
        />
      </SwitchList>
      <FieldPanel>
        {/* 自動分配方式の選択肢は長いため、入り切る幅を割り当てる。 */}
        <div className="grid gap-4 lg:grid-cols-[fit-content(60%)_minmax(0,1fr)]">
          <RadioFormField
            control={control}
            name="autoDistributionMode"
            label={messages.criterion.autoDistributionMode}
            options={AUTO_DISTRIBUTION_MODES.map((value) => ({
              value,
              label: messages.criterion.autoDistributionModes[value],
            }))}
          />
          <TextFormField
            control={control}
            name="minimumUnit"
            label={messages.criterion.minimumUnit}
            description={messages.criterion.minimumUnitDescription}
            inputMode="decimal"
          />
        </div>
      </FieldPanel>
    </div>
  );
}

// --------------------------------------------------
// 確認の表示

/**
 * 評価軸の設定の項目の見出し。
 * APIの入力エラーの項目名も、この見出しで示す。
 */
export function criterionFieldLabels(messages: Messages): Record<CriterionSettingKey, string> {
  return {
    name: messages.criterionForm.name,
    description: messages.targets.description,
    relatedUrl: messages.targets.relatedUrl,
    status: messages.targets.status,
    isPublic: messages.criterionForm.visibility,
    transferEnabled: messages.criterion.transferEnabled,
    exchangeEnabled: messages.criterion.exchangeEnabled,
    buyNowEnabled: messages.criterion.buyNowEnabled,
    autoDistributionMode: messages.criterion.autoDistributionMode,
    minimumUnit: messages.criterion.minimumUnit,
  };
}

/**
 * 評価軸の設定の1項目の値の表示。
 */
function settingValueOf<TKey extends CriterionSettingKey>(
  key: TKey,
  value: CriterionSettings[TKey],
  messages: Messages,
): ReactNode {
  switch (key) {
    case "relatedUrl": {
      const urls = value as string[];
      return urls.length === 0 ? (
        messages.criterionForm.none
      ) : (
        <ul>
          {urls.map((url) => (
            <li key={url}>
              <ExternalLink href={url} />
            </li>
          ))}
        </ul>
      );
    }
    case "status":
      return messages.criterionForm.statuses[value as CriterionSettings["status"]];
    case "isPublic":
      return value === true ? messages.criterionForm.public : messages.criterionForm.private;
    case "transferEnabled":
    case "exchangeEnabled":
    case "buyNowEnabled":
      return value === true ? messages.criterion.allowed : messages.criterion.notAllowed;
    case "autoDistributionMode":
      return messages.criterion.autoDistributionModes[
        value as CriterionSettings["autoDistributionMode"]
      ];
    case "minimumUnit":
      return formatAmountForDisplay(value as string);
    default:
      return <span className="whitespace-pre-wrap">{value as string}</span>;
  }
}

/**
 * 作成する評価軸の全設定の確認。
 */
export function CriterionSettingsView({ settings }: Readonly<{ settings: CriterionSettings }>) {
  const messages = useMessages();
  const labels = criterionFieldLabels(messages);
  return (
    <FieldList
      layout="summary"
      fields={CRITERION_SETTING_KEYS.map((key) => [
        labels[key],
        settingValueOf(key, settings[key], messages),
      ])}
    />
  );
}

/**
 * 更新する評価軸の、変わる項目の変更前と変更後の確認。
 */
export function CriterionChangesView({
  current,
  changes,
}: Readonly<{ current: CriterionSettings; changes: Partial<CriterionSettings> }>) {
  const messages = useMessages();
  const labels = criterionFieldLabels(messages);
  return (
    <SettingChangesTable
      changes={CRITERION_SETTING_KEYS.filter((key) => key in changes).map((key) => ({
        label: labels[key],
        before: settingValueOf(key, current[key], messages),
        after: settingValueOf(key, changes[key]!, messages),
      }))}
    />
  );
}
