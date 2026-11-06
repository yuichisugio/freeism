import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";
import * as v from "valibot";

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
import { PersonName } from "../target-display";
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
 * 評価軸・パッケージの管理者の一覧・追加・解除。
 * 追加はユーザーIDを指定し、相手の受諾なしに管理者にする。
 * 解除は取り消せないため確認してから送り、自分を解除すると管理者から抜けて管理対象の一覧へ移る。
 * 最後の管理者も抜けられ、その後は全体管理者だけが管理できることを確認の中で示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packagespointpackageidadmins
 * @see ../../routes/criteria/$evaluationCriterionId/manage.test.tsx
 */
export function TargetAdmins({
  path,
  admins,
  userId,
}: Readonly<{ path: string; admins: readonly Admin[]; userId: string }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  const form = useForm({
    resolver: valibotResolver(adminFormSchema),
    defaultValues: { userId: "" },
  });
  const add = useMutation({
    mutationFn: async (body: v.InferOutput<typeof adminFormSchema>) =>
      (await requestApi<SuccessBody<Admin>>(`${path}/admins`, { method: "POST", body })).data,
    onSuccess: (admin) => {
      const name = admin.hidden ? form.getValues("userId") : displayUserName(admin.name, messages);
      const alreadyAdmin = admins.some(
        (current) => !current.hidden && !admin.hidden && current.userId === admin.userId,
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
      // 自分が抜けると管理できなくなるため、取得し直す前に管理対象の一覧へ移る。
      if (admin.userId === userId) await navigate({ to: "/settings/managed" });
      else setNotice({ kind: "removed", name: displayUserName(admin.name, messages) });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  const isLastAdmin = admins.length === 1;

  return (
    <div className="flex flex-col gap-4">
      {notice !== null && (
        <CompletionNotice
          key={`${notice.kind}-${notice.name}`}
          title={formatMessage(messages.adminSettings.notices[notice.kind], { name: notice.name })}
        />
      )}
      <p className="text-sm">
        {formatMessage(messages.adminSettings.count, { count: admins.length, limit: ADMIN_LIMIT })}
      </p>
      <ul className="divide-y divide-separator text-sm">
        {admins.map((admin, index) => (
          // 隠す管理者はIDを持たないため、追加日時の順で区別する。
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} className="flex flex-wrap items-center gap-2 py-2">
            <PersonName person={admin} />
            <span className="text-xs text-muted">
              {formatMessage(messages.targets.addedAt, { addedAt: formatDateTime(admin.addedAt) })}
            </span>
            {!admin.hidden && (
              <span className="ml-auto">
                {admin.userId === userId ? (
                  <ConfirmActionButton
                    label={messages.adminSettings.leave}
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
                    title={messages.adminSettings.removeTitle}
                    description={formatMessage(messages.adminSettings.removeDescription, {
                      name: displayUserName(admin.name, messages),
                    })}
                    isPending={remove.isPending && remove.variables.userId === admin.userId}
                    onConfirm={() => remove.mutate(admin)}
                  />
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {remove.isError && <ProblemMessage error={remove.error} />}
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            setNotice(null);
            add.mutate(body);
          })(event)
        }
      >
        <TextFormField
          control={form.control}
          name="userId"
          label={messages.adminSettings.userId}
          description={messages.adminSettings.userIdDescription}
        />
        {add.isError && <ProblemMessage error={add.error} />}
        <div>
          <Button type="submit" isPending={add.isPending}>
            {messages.adminSettings.add}
          </Button>
        </div>
      </form>
    </div>
  );
}
