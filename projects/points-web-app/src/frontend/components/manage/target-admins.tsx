import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, cardVariants } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import * as v from "valibot";

import type { OAuthClientAdmin } from "../../../shared/contracts/oauth-clients";
import type { Admin } from "../../../shared/contracts/person";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { idSchema } from "../../../shared/schemas/common";
import { requestApi } from "../../api/api-client";
import { displayUserName } from "../../i18n/display-names";
import { formatDateTime } from "../../i18n/format";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { ConfirmActionButton } from "../confirm-action-button";
import { CompletionNotice } from "../confirmation-panel";
import { TextFormField } from "../form-fields";
import { ProblemMessage } from "../problem-message";
import { Row, RowList } from "../row-list";
import { PersonName, ProfileSection } from "../target-display";
import { useUnsavedChanges } from "../unsaved-changes";

/**
 * 評価軸・パッケージの管理者の上限人数。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
const ADMIN_LIMIT = 20;

/**
 * 管理者の追加のフォームの検証。
 */
const adminFormSchema = v.object({ userId: idSchema });

/**
 * 管理者の操作の完了の案内。
 */
type AdminNotice = { kind: "added" | "alreadyAdmin" | "removed"; name: string };

/**
 * 評価軸・パッケージ・OAuthクライアントの管理者の一覧・追加・解除。
 * 追加はユーザーIDを指定し、相手の受諾なしに管理者にする。
 * 解除は取り消せないため確認してから送り、自分を解除すると管理者から抜けて`onLeft`を呼ぶ。
 * 呼び出し側は、管理できなくなった画面から移るか、留まる画面で完了を案内する。
 * 最後の管理者も抜けられ、その後は全体管理者だけが管理できることを確認の中で示す。
 * OAuthクライアントの管理者は名前とIDを隠さないため、追加の応答は`hidden`を持たない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packagespointpackageidadmins
 * @see ../../routes/criteria/$evaluationCriterionId/manage.test.tsx
 */
export function TargetAdmins({
  path,
  admins,
  userId,
  onLeft,
}: Readonly<{
  path: string;
  admins: readonly Admin[];
  userId: string;
  onLeft: () => void | Promise<void>;
}>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  const form = useForm({
    resolver: valibotResolver(adminFormSchema),
    defaultValues: { userId: "" },
  });
  const add = useMutation({
    mutationFn: async (body: v.InferOutput<typeof adminFormSchema>) =>
      (
        await requestApi<SuccessBody<Admin | OAuthClientAdmin>>(`${path}/admins`, {
          method: "POST",
          body,
        })
      ).data,
    onSuccess: (admin) => {
      const shown = "hidden" in admin && admin.hidden ? null : admin;
      const name =
        shown === null ? form.getValues("userId") : displayUserName(shown.name, messages);
      const alreadyAdmin = admins.some(
        (current) => !current.hidden && shown !== null && current.userId === shown.userId,
      );
      setNotice({ kind: alreadyAdmin ? "alreadyAdmin" : "added", name });
      form.reset();
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const remove = useMutation({
    mutationFn: async (admin: Extract<Admin, { hidden: false }>) => {
      await requestApi<void>(`${path}/admins/${encodeURIComponent(admin.userId)}`, {
        method: "DELETE",
      });
      return admin;
    },
    onSuccess: async (admin) => {
      // 自分が抜けると管理できなくなるため、取得し直す前に呼び出し側へ伝える。
      if (admin.userId === userId) await onLeft();
      else setNotice({ kind: "removed", name: displayUserName(admin.name, messages) });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  const isLastAdmin = admins.length === 1;

  return (
    <>
      {notice !== null && (
        <CompletionNotice
          key={`${notice.kind}-${notice.name}`}
          title={formatMessage(messages.adminSettings.notices[notice.kind], { name: notice.name })}
        />
      )}
      <ProfileSection
        title={messages.targets.admins}
        action={
          <span className="text-[13px] text-muted tabular-nums">
            {formatMessage(messages.adminSettings.count, {
              count: admins.length,
              limit: ADMIN_LIMIT,
            })}
          </span>
        }
      >
        <RowList>
          {admins.map((admin, index) => (
            // 隠す管理者はIDを持たないため、追加日時の順で区別する。
            // oxlint-disable-next-line react/no-array-index-key
            <Row
              key={index}
              detail={formatMessage(messages.targets.addedAt, {
                addedAt: formatDateTime(admin.addedAt),
              })}
              end={
                admin.hidden ? undefined : admin.userId === userId ? (
                  <ConfirmActionButton
                    label={messages.adminSettings.leave}
                    triggerLabel={messages.adminSettings.leave}
                    title={messages.adminSettings.leaveTitle}
                    description={
                      isLastAdmin
                        ? `${messages.adminSettings.leaveDescription}${messages.adminSettings.lastAdminNotice}`
                        : messages.adminSettings.leaveDescription
                    }
                    isPending={remove.isPending && remove.variables.userId === admin.userId}
                    onConfirm={() => remove.mutate(admin)}
                  />
                ) : (
                  <ConfirmActionButton
                    label={formatMessage(messages.adminSettings.remove, {
                      name: displayUserName(admin.name, messages),
                    })}
                    triggerLabel={messages.adminSettings.removeShort}
                    title={messages.adminSettings.removeTitle}
                    description={formatMessage(messages.adminSettings.removeDescription, {
                      name: displayUserName(admin.name, messages),
                    })}
                    isPending={remove.isPending && remove.variables.userId === admin.userId}
                    onConfirm={() => remove.mutate(admin)}
                  />
                )
              }
            >
              <PersonName person={admin} />
            </Row>
          ))}
        </RowList>
        {remove.isError && <ProblemMessage error={remove.error} />}
      </ProfileSection>
      <form
        noValidate
        className={cardVariants().base()}
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            setNotice(null);
            add.mutate(body);
          })(event)
        }
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-2">
          <TextFormField
            control={form.control}
            name="userId"
            label={messages.adminSettings.userId}
            description={messages.adminSettings.userIdDescription}
          />
          {/* 横に並べる幅では、入力欄の名前の高さだけ下げ、入力欄とそろえる。 */}
          <Button type="submit" isPending={add.isPending} className="shrink-0 md:mt-6">
            {messages.adminSettings.add}
          </Button>
        </div>
        {add.isError && <ProblemMessage error={add.error} />}
      </form>
    </>
  );
}
