import { valibotResolver } from "@hookform/resolvers/valibot";
import {
  Alert,
  Button,
  buttonVariants,
  Card,
  Chip,
  Description,
  FieldError,
  Input,
  TextField,
} from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import * as v from "valibot";

import type { AutoDistributionSetting } from "../../../shared/contracts/auto-distribution";
import type { PointPackageBody } from "../../../shared/contracts/point-package";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { AUTO_DISTRIBUTION_TARGET_LIMIT } from "../../../shared/schemas/auto-distribution";
import { amountTextSchema } from "../../../shared/schemas/common";
import { isResourceNotFound, requestApi } from "../../api/api-client";
import { Amount } from "../../components/amount";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
} from "../../components/confirmation-panel";
import { RadioFormField, SwitchFormField, TextFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice, Row, RowList } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { ShareBar } from "../../components/share-bar";
import { FieldList, PackageLink, ProfileSection } from "../../components/target-display";
import { TargetDot } from "../../components/target-mark";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { displayTargetName } from "../../i18n/display-names";
import { formErrorText } from "../../i18n/field-errors";
import { formatShare } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT, apiQueryOptions } from "../../query/api-query";
import { ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/auto-distribution")({
  validateSearch: (search): { add?: string } => ({ add: searchTextOf(search.add) }),
  component: AutoDistributionPage,
});

// --------------------------------------------------
// 入力の形と検証

/**
 * 割合で分配するときの上限（100%）の誤りのコード。
 */
const PERCENT_OUT_OF_RANGE_CODE = "DISTRIBUTION_PERCENT_OUT_OF_RANGE";

/**
 * 配分割合の入力。
 * 1以上の安全整数を表す十進数の文字列とする。
 */
const weightTextSchema = v.pipe(
  v.string(),
  v.regex(/^\d+$/, "INTEGER"),
  v.check((text) => Number.isSafeInteger(Number(text)), "SAFE_INTEGER"),
  v.check((text) => Number(text) >= 1, "MIN_VALUE"),
);

/**
 * 公式パッケージ・自動分配の設定のフォームの検証。
 * 分配する割合または固定額は、有効にするときは必須とし、無効のときは空欄を許す。
 * 値は金額の共通の書式で0以上とし、割合は100以下とする。
 * 登録・件数・重複・展開の上限と、パッケージを使えるかはサーバーで検証する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
const settingFormSchema = v.pipe(
  v.object({
    enabled: v.boolean(),
    distributionBasis: v.picklist(["PERCENT", "FIXED_AMOUNT"]),
    distributionValue: v.union([
      v.literal(""),
      v.pipe(
        amountTextSchema,
        v.check((text) => !text.startsWith("-"), "MIN_VALUE"),
      ),
    ]),
    targets: v.array(
      v.object({
        pointPackageId: v.string(),
        name: v.string(),
        anonymized: v.boolean(),
        weight: weightTextSchema,
      }),
    ),
  }),
  v.forward(
    v.check((form) => !form.enabled || form.distributionValue !== "", "REQUIRED"),
    ["distributionValue"],
  ),
  v.forward(
    v.check(
      (form) =>
        form.distributionBasis !== "PERCENT" ||
        form.distributionValue === "" ||
        Number(form.distributionValue) <= 100,
      PERCENT_OUT_OF_RANGE_CODE,
    ),
    ["distributionValue"],
  ),
);

/**
 * フォームの値。
 * 登録したパッケージは、表示に使う名前と匿名かを持つ。
 */
type SettingForm = v.InferOutput<typeof settingFormSchema>;

/**
 * 登録したパッケージの1件の入力。
 */
type TargetInput = SettingForm["targets"][number];

/**
 * 本人のプロフィールの公式パッケージの区画から、フォームの値を作る。
 * 未設定の決め方は割合とし、値は空欄とする。
 */
function settingFormOf(section: UserProfile["pointPackages"]): SettingForm {
  if (!("items" in section)) {
    return { enabled: false, distributionBasis: "PERCENT", distributionValue: "", targets: [] };
  }
  return {
    enabled: section.autoDistributionEnabled === true,
    distributionBasis: section.distributionBasis ?? "PERCENT",
    distributionValue: section.distributionValue ?? "",
    targets: section.items.map((item) => ({
      pointPackageId: item.pointPackageId ?? "",
      name: item.name,
      anonymized: item.anonymized,
      weight: String(item.weight),
    })),
  };
}

/**
 * フォームの値から、保存の本文を作る。
 * 登録が0件なら、自動分配を無効にして送る。
 * 分配する額の決め方と値は組で送り、値が空欄なら両方を省く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
function requestBodyOf(form: SettingForm) {
  return {
    enabled: form.enabled && form.targets.length > 0,
    ...(form.distributionValue === ""
      ? {}
      : { distributionBasis: form.distributionBasis, distributionValue: form.distributionValue }),
    targets: form.targets.map(({ pointPackageId, weight }) => ({
      pointPackageId,
      weight: Number(weight),
    })),
  };
}

// --------------------------------------------------

/**
 * 公式パッケージと自動分配の設定の画面。
 * 公式パッケージの登録・表示順・配分割合と、自動分配の有効・無効、分配する割合または固定額を、画面の中の確認を経てまとめて保存する。
 * パッケージのプロフィールの「公式パッケージに追加」から`add`にパッケージのIDを受け取り、未保存の登録として追加する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 * @see ./auto-distribution.test.tsx
 */
function AutoDistributionPage() {
  const messages = useMessages();
  const { add } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // 追加するパッケージのIDを受け取ったら、URLから消す。
  // 再読み込みや戻る操作で、保存していない追加を繰り返さないためである。
  const [addId] = useState(add);
  useEffect(() => {
    if (add !== undefined) void navigate({ search: {}, replace: true, ignoreBlocker: true });
  }, [add, navigate]);
  return (
    <SettingsLayout title={messages.pageTitles.autoDistribution}>
      {(user) => <SettingLoader userId={user.id} addId={addId} />}
    </SettingsLayout>
  );
}

/**
 * 本人のプロフィールから現在の設定を取得し、フォームを描く。
 */
function SettingLoader({ userId, addId }: Readonly<{ userId: string; addId?: string }>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <LoadState query={profile}>
      {({ data }) => <SettingFormView key={data.id} section={data.pointPackages} addId={addId} />}
    </LoadState>
  );
}

/**
 * 設定のフォームと、保存する内容の確認。
 */
function SettingFormView({
  section,
  addId,
}: Readonly<{ section: UserProfile["pointPackages"]; addId?: string }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const form = useForm<SettingForm>({
    resolver: valibotResolver(settingFormSchema),
    defaultValues: settingFormOf(section),
  });
  const targets = useFieldArray({ control: form.control, name: "targets" });
  // 確認中の保存の内容。入力を変えたら確認をやり直す。
  const [confirming, setConfirming] = useState<SettingForm | null>(null);
  // 一度保存したら、`add`で追加した案内を出さない。
  const [saved, setSaved] = useState(false);
  useUnsavedChanges(form.formState.isDirty || confirming !== null, () => {
    form.reset();
    setConfirming(null);
  });
  const addNotice = useAddFromQuery(addId, form.getValues, (target) => targets.append(target));
  const save = useMutation({
    mutationFn: (values: SettingForm) =>
      requestApi<SuccessBody<AutoDistributionSetting>>("/me/auto-distribution-setting", {
        method: "PUT",
        body: requestBodyOf(values),
      }),
    onSuccess: ({ data }, values) => {
      // 保存した設定を初期値にする。配分割合は、サーバーが最大公約数で正規化した値とする。
      form.reset({
        ...values,
        enabled: data.enabled === true,
        targets: values.targets.map((target, index) => ({
          ...target,
          weight: String(data.targets[index]?.weight ?? target.weight),
        })),
      });
      setConfirming(null);
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });

  if (confirming !== null) {
    return (
      <SettingConfirmation
        values={confirming}
        isSaving={save.isPending}
        error={save.isError ? save.error : null}
        onBack={() => {
          save.reset();
          setConfirming(null);
        }}
        onSave={() => save.mutate(confirming)}
      />
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-7"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          save.reset();
          setConfirming(values);
        })(event)
      }
    >
      {save.isSuccess && <CompletionNotice title={messages.form.saved} />}
      {addNotice !== null && !saved && (
        <Alert status={addNotice.status}>
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{addNotice.text}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <DistributionFields
        form={form}
        isActive={"items" in section && section.autoDistributionEnabled === true}
      />
      <TargetList
        form={form}
        fields={targets.fields}
        onMove={(from, to) => targets.move(from, to)}
        onRemove={(index) => {
          targets.remove(index);
          // 最後の1件を解除したら、自動分配を無効にする。
          if (form.getValues("targets").length === 0) form.setValue("enabled", false);
        }}
      />
      <FormActions>
        <Button type="submit">{messages.form.confirm}</Button>
      </FormActions>
    </form>
  );
}

/**
 * `add`で受け取ったパッケージを、登録の末尾に未保存で追加する。
 * パッケージは本人の取得で読み、本人が編集できる非公開のパッケージも追加できるようにする。
 * 登録済み・上限・見つからない場合は追加せず、その旨の案内を返す。
 */
function useAddFromQuery(
  addId: string | undefined,
  getValues: () => SettingForm,
  append: (target: TargetInput) => void,
): { status: "success" | "warning" | "danger"; text: string } | null {
  const messages = useMessages();
  // 追加できるかは、画面を開いたときの登録で決める。
  const [initial] = useState(() => {
    const { targets } = getValues();
    return {
      registered: targets.some((target) => target.pointPackageId === addId),
      limitReached: targets.length >= AUTO_DISTRIBUTION_TARGET_LIMIT,
    };
  });
  const pointPackage = useQuery({
    ...apiQueryOptions<PointPackageBody>({
      path: `/point-packages/${encodeURIComponent(addId ?? "")}`,
      access: "session",
    }),
    enabled: addId !== undefined && !initial.registered && !initial.limitReached,
  });
  const loaded = pointPackage.data?.data;
  // 取得したパッケージを、フォームの登録の末尾へ1回だけ足す。
  // 足した後に本人が解除した場合は、足し直さない。
  const appended = useRef(false);
  useEffect(() => {
    if (loaded === undefined || appended.current) return;
    appended.current = true;
    append({ pointPackageId: loaded.id, name: loaded.name, anonymized: false, weight: "1" });
  }, [loaded, append]);

  if (addId === undefined) return null;
  if (loaded !== undefined) {
    return {
      status: "success",
      text: formatMessage(messages.autoDistributionSettings.added, { name: loaded.name }),
    };
  }
  if (initial.registered) {
    return { status: "warning", text: messages.autoDistributionSettings.alreadyRegistered };
  }
  if (initial.limitReached) {
    return {
      status: "warning",
      text: formatMessage(messages.autoDistributionSettings.limitReached, {
        limit: AUTO_DISTRIBUTION_TARGET_LIMIT,
      }),
    };
  }
  if (isResourceNotFound(pointPackage.error)) {
    return { status: "danger", text: messages.autoDistributionSettings.addNotFound };
  }
  return null;
}

/**
 * フォームの操作。
 */
type SettingFormApi = ReturnType<typeof useForm<SettingForm>>;

/**
 * 登録したパッケージの一覧。
 * 表示順の並べ替え・配分割合の入力・登録の解除を行い、全体に対する割合を表示する。
 */
function TargetList({
  form,
  fields,
  onMove,
  onRemove,
}: Readonly<{
  form: SettingFormApi;
  fields: readonly (TargetInput & { id: string })[];
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}>) {
  const messages = useMessages();
  const language = useLanguage();
  const weights = useWatch({ control: form.control, name: "targets" }).map(({ weight }) =>
    /^[1-9]\d*$/.test(weight) ? Number(weight) : 0,
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  return (
    <ProfileSection
      title={messages.autoDistributionSettings.targets}
      action={
        <Link to="/search" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          {messages.autoDistributionSettings.findPackages}
        </Link>
      }
    >
      {fields.length === 0 ? (
        <EmptyNotice>{messages.autoDistributionSettings.targetsEmpty}</EmptyNotice>
      ) : (
        <>
          <ShareBar
            items={fields.map((field, index) => ({
              id: field.pointPackageId,
              weight: weights[index] ?? 0,
            }))}
          />
          <RowList>
            {fields.map((field, index) => {
              const name = displayTargetName(field, messages);
              return (
                <Row
                  key={field.id}
                  mark={<TargetDot id={field.pointPackageId} />}
                  end={
                    <>
                      <WeightField
                        control={form.control}
                        name={`targets.${index}.weight`}
                        label={formatMessage(messages.autoDistributionSettings.weight, { name })}
                      />
                      {(weights[index] ?? 0) > 0 && (
                        <span className="min-w-30 text-right tabular-nums">
                          {formatShare(weights[index]!, totalWeight, language)}
                        </span>
                      )}
                      <span className="flex">
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label={formatMessage(messages.autoDistributionSettings.moveUp, {
                            name,
                          })}
                          isDisabled={index === 0}
                          onPress={() => onMove(index, index - 1)}
                        >
                          <ChevronUp aria-hidden="true" size={16} />
                        </Button>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label={formatMessage(messages.autoDistributionSettings.moveDown, {
                            name,
                          })}
                          isDisabled={index === fields.length - 1}
                          onPress={() => onMove(index, index + 1)}
                        >
                          <ChevronDown aria-hidden="true" size={16} />
                        </Button>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label={formatMessage(messages.autoDistributionSettings.remove, {
                            name,
                          })}
                          onPress={() => onRemove(index)}
                        >
                          <X aria-hidden="true" size={16} />
                        </Button>
                      </span>
                    </>
                  }
                >
                  {field.anonymized ? (
                    // 本人には、閲覧できなくなった非公開のパッケージも見分けられるようIDを示す。
                    <span>
                      {name}
                      <span className="block text-xs wrap-anywhere text-muted">
                        {formatMessage(messages.targets.id, { id: field.pointPackageId })}
                      </span>
                    </span>
                  ) : (
                    <PackageLink id={field.pointPackageId} name={name} />
                  )}
                </Row>
              );
            })}
          </RowList>
          <p className="text-[13px] text-muted">
            {messages.autoDistributionSettings.normalizationNote}
          </p>
        </>
      )}
    </ProfileSection>
  );
}

/**
 * 一覧の行に置く、配分割合の短い入力欄。
 * 名前は隣に示すため、入力欄の名前は読み上げだけにし、誤りは入力欄の左に表示する。
 */
function WeightField({
  control,
  name,
  label,
}: Readonly<{
  control: SettingFormApi["control"];
  name: `targets.${number}.weight`;
  label: string;
}>) {
  const messages = useMessages();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = formErrorText(fieldState.error, messages);
        return (
          <TextField
            aria-label={label}
            name={field.name}
            value={field.value}
            onChange={field.onChange}
            onBlur={field.onBlur}
            isInvalid={error !== undefined}
            validationBehavior="aria"
            className="flex-row items-center gap-2"
          >
            {error !== undefined && <FieldError>{error}</FieldError>}
            <Input ref={field.ref} inputMode="numeric" className="w-20 text-right tabular-nums" />
          </TextField>
        );
      }}
    />
  );
}

/**
 * 自動分配の有効・無効と、分配する額の決め方と値の入力。
 * 登録が0件の間は、有効にできない。
 * `isActive`は、保存した設定で自動分配が有効かとする。
 */
function DistributionFields({
  form,
  isActive,
}: Readonly<{ form: SettingFormApi; isActive: boolean }>) {
  const messages = useMessages();
  const [basis, targets] = useWatch({
    control: form.control,
    name: ["distributionBasis", "targets"],
  });
  return (
    <Card>
      <div className="flex flex-col items-start gap-1">
        <SwitchFormField
          control={form.control}
          name="enabled"
          label={messages.autoDistributionSettings.enabled}
          isDisabled={targets.length === 0}
        />
        {targets.length === 0 && (
          <Description>{messages.autoDistributionSettings.enabledRequiresTarget}</Description>
        )}
        {isActive && (
          <Chip size="sm" color="success">
            {messages.autoDistributionSettings.status}
          </Chip>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <RadioFormField
          control={form.control}
          name="distributionBasis"
          label={messages.autoDistributionSettings.basis}
          options={(["PERCENT", "FIXED_AMOUNT"] as const).map((value) => ({
            value,
            label: messages.autoDistributionSettings.bases[value],
          }))}
        />
        <TextFormField
          control={form.control}
          name="distributionValue"
          label={
            basis === "PERCENT"
              ? messages.autoDistributionSettings.valuePercent
              : messages.autoDistributionSettings.valueFixedAmount
          }
          inputMode="decimal"
        />
      </div>
    </Card>
  );
}

/**
 * 保存する内容の確認。
 * 自動分配の有効・無効、分配する額、登録するパッケージと全体に対する割合を表示する。
 */
function SettingConfirmation({
  values,
  isSaving,
  error,
  onBack,
  onSave,
}: Readonly<{
  values: SettingForm;
  isSaving: boolean;
  error: unknown;
  onBack: () => void;
  onSave: () => void;
}>) {
  const messages = useMessages();
  const language = useLanguage();
  const body = requestBodyOf(values);
  const totalWeight = body.targets.reduce((sum, target) => sum + target.weight, 0);
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={isSaving} onPress={onBack}>
            {messages.form.edit}
          </Button>
          <Button isPending={isSaving} onPress={onSave}>
            {messages.form.save}
          </Button>
        </>
      }
    >
      <FieldList
        layout="summary"
        fields={[
          [
            messages.userProfile.autoDistribution,
            body.enabled ? messages.userProfile.enabled : messages.userProfile.disabled,
          ],
          [
            messages.autoDistributionSettings.basis,
            body.distributionBasis === undefined
              ? null
              : messages.autoDistributionSettings.bases[body.distributionBasis],
          ],
          [
            body.distributionBasis === "PERCENT"
              ? messages.autoDistributionSettings.valuePercent
              : messages.autoDistributionSettings.valueFixedAmount,
            body.distributionValue === undefined ? null : (
              <Amount key="value" value={body.distributionValue} />
            ),
          ],
        ]}
      />
      {values.targets.length === 0 ? (
        <p className="text-muted">{messages.autoDistributionSettings.targetsEmpty}</p>
      ) : (
        <RowList label={messages.autoDistributionSettings.targets}>
          {values.targets.map((target, index) => (
            <Row
              key={target.pointPackageId}
              end={
                <span className="tabular-nums">
                  {formatShare(body.targets[index]!.weight, totalWeight, language)}
                </span>
              }
            >
              {displayTargetName(target, messages)}
            </Row>
          ))}
        </RowList>
      )}
      {error !== null && (
        <ProblemMessage
          error={error}
          fieldLabels={Object.fromEntries(
            values.targets.map((target, index) => [
              `targets.${index}.pointPackageId`,
              displayTargetName(target, messages),
            ]),
          )}
        />
      )}
    </ConfirmationPanel>
  );
}
