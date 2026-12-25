import { Button } from "@heroui/react";
import { Plus, X } from "lucide-react";
import { useId, useRef } from "react";
import { useFieldArray } from "react-hook-form";
import * as v from "valibot";

import type { InputErrorCode } from "../../../shared/contracts/error-codes.ts";
import type { UserProfile } from "../../../shared/contracts/users.ts";
import { profileFieldSchemas } from "../../../shared/schemas/profile.ts";
import { apiPath } from "../../api/api-client.ts";
import { authClient } from "../../auth/auth-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { errorMessages } from "../../i18n/messages/error-messages.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { ButtonLink } from "../app-link.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { FormTextField, SubmitButton, useValidatedForm } from "../form.tsx";
import { Notice } from "../notice.tsx";
import { Panel, Section } from "../panel.tsx";

type ProfileInput = v.InferOutput<v.ObjectSchema<typeof profileFieldSchemas, undefined>>;

/** 件数を先に確かめる検証では、要素の入力の型が不明になるため、フォームの値の型を付ける。 */
const profileSchema = v.object(profileFieldSchemas) as v.GenericSchema<ProfileInput>;

const pickInput = ({ name, externalAccounts }: UserProfile): ProfileInput => ({
  name,
  externalAccounts,
});

/**
 * 表示名と、外部サービスのアカウント名の編集。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィール
 */
export function ProfileForm({ profile }: { profile: UserProfile }) {
  const messages = useMessages(settingsMessages).profile;
  const form = useValidatedForm({ schema: profileSchema, defaultValues: pickInput(profile) });
  const { control, formState } = form;
  const profilePath = apiPath`/users/${profile.userId}`;
  const save = useApiMutation<ProfileInput, UserProfile>((input) => ({
    method: "PATCH",
    path: profilePath,
    body: input,
  }));
  /** 編集を始めたら、保存の完了の案内を消す。 */
  const clearSaved = () => save.isSuccess && save.reset();

  const submit = form.handleSubmit((input) =>
    save.mutate(input, {
      onSuccess: (saved) => {
        form.reset(pickInput(saved));
        // 共通ヘッダーの表示名も、保存した内容に変える。
        authClient.$store.notify("$sessionSignal");
      },
    }),
  );

  return (
    <form className="grid gap-7" noValidate onChangeCapture={clearSaved} onSubmit={submit}>
      {save.isSuccess && (
        <Notice isFocused status="success">
          {messages.saved}
        </Notice>
      )}
      <Panel>
        <FormTextField autoComplete="off" control={control} label={messages.name} name="name" />
      </Panel>
      <ExternalAccounts form={form} onRowsChange={clearSaved} />
      {save.error && (
        <FailureNotice
          error={save.error}
          fieldLabels={{ name: messages.name, externalAccounts: messages.externalAccounts }}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <ButtonLink href={profilePath} variant="ghost">
          {messages.view}
        </ButtonLink>
        <SubmitButton isPending={save.isPending || formState.isSubmitting}>
          {messages.save}
        </SubmitButton>
      </div>
    </form>
  );
}

// --------------------------------------------------

function ExternalAccounts({
  form: { control, formState },
  onRowsChange,
}: {
  form: ReturnType<typeof useValidatedForm<ProfileInput, ProfileInput>>;
  /** 行を足すか外したとき。ボタンの操作では、フォームの入力のイベントが起きない。 */
  onRowsChange: () => void;
}) {
  const messages = useMessages(settingsMessages).profile;
  const { fields, append, remove } = useFieldArray({ control, name: "externalAccounts" });
  const addRef = useRef<HTMLButtonElement>(null);
  const errors = formState.errors.externalAccounts;

  return (
    <Section title={messages.externalAccounts}>
      <Panel>
        {fields.map(({ id }, index) => (
          <ExternalAccountRow error={errors?.[index]?.message} key={id} position={index + 1}>
            <FormTextField
              autoComplete="off"
              control={control}
              label={messages.service}
              name={`externalAccounts.${index}.service`}
            />
            <FormTextField
              autoComplete="off"
              control={control}
              label={messages.accountName}
              name={`externalAccounts.${index}.accountName`}
            />
            <Button
              aria-label={messages.remove}
              className="mt-6"
              isIconOnly
              onPress={() => {
                remove(index);
                onRowsChange();
                // 押したボタンがなくなるため、残るボタンへフォーカスを移す。
                addRef.current?.focus();
              }}
              variant="ghost"
            >
              <X aria-hidden="true" />
            </Button>
          </ExternalAccountRow>
        ))}
        <InputErrorText code={errors?.root?.message} />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onPress={() => {
              append({ service: "", accountName: "" });
              onRowsChange();
            }}
            ref={addRef}
            size="sm"
            variant="outline"
          >
            <Plus aria-hidden="true" />
            {messages.add}
          </Button>
          <p className="text-muted text-[13px]">{messages.externalAccountsNote}</p>
        </div>
      </Panel>
    </Section>
  );
}

/** 1件の入力欄の組。サービス名の重複など、行全体の誤りを下に示す。 */
function ExternalAccountRow({
  position,
  error,
  children,
}: {
  position: number;
  error: string | undefined;
  children: React.ReactNode;
}) {
  const messages = useMessages(settingsMessages).profile;
  const errorId = useId();
  return (
    <fieldset aria-describedby={error && errorId}>
      <legend className="sr-only">{messages.item(position)}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
        {children}
      </div>
      <InputErrorText code={error} id={errorId} />
    </fieldset>
  );
}

/** 1つの入力欄に当たらない誤り。`useValidatedForm()`の誤りは、メッセージにコードを持つ。 */
function InputErrorText({ code, id }: { code: string | undefined; id?: string }) {
  const messages = useMessages(errorMessages).input;
  if (!code) return null;
  return (
    <p className="text-danger mt-1 text-xs" id={id} role="alert">
      {messages[code as InputErrorCode]}
    </p>
  );
}
