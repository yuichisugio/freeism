import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import type { TargetRevision } from "../../../shared/contracts/managed-target";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { ApiError, requestApi } from "../../api/api-client";
import { useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { ConfirmActionButton } from "../confirm-action-button";
import { ConfirmationPanel } from "../confirmation-panel";
import { ProblemMessage } from "../problem-message";
import { Row, RowList } from "../row-list";
import { ProfileSection } from "../target-display";

/**
 * 評価軸・パッケージの管理画面の、設定の更新と完全削除で共通に使う部品。
 * 更新・削除には確認の`QUERY`と`Idempotency-Key`がなく、取得した今の`version`を`expectedVersion`で送って競合を見つける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1point-packagespointpackageid
 */

// --------------------------------------------------

/**
 * 変えた項目を画面の中で確認してから、今の`version`を付けて部分更新する操作の状態。
 * 更新が完了したら確認を閉じる。
 * 成否によらず取得結果を古いものにし、競合（`409 VERSION_CONFLICT`）の後も今の`version`と内容を取得し直す。
 * フォームは、取得し直した内容で作り直す（React Hook Formの`values`）。
 */
export function useTargetUpdate<TChanges extends object>({
  path,
  expectedVersion,
}: {
  path: string;
  expectedVersion: number;
}) {
  const queryClient = useQueryClient();
  // 確認している変更。
  // 確認を閉じている間は`null`とする。
  const [changes, setChanges] = useState<TChanges | null>(null);
  const mutation = useMutation({
    mutationFn: async (body: TChanges) =>
      (
        await requestApi<SuccessBody<TargetRevision>>(path, {
          method: "PATCH",
          body: { expectedVersion, ...body },
        })
      ).data,
    onSuccess: () => setChanges(null),
    onSettled: () => queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT }),
  });
  return {
    changes,
    mutation,
    /** 変更を確認する。 */
    start: (next: TChanges) => {
      mutation.reset();
      setChanges(next);
    },
    /** 確認を閉じて、入力に戻る。 */
    cancel: () => {
      mutation.reset();
      setChanges(null);
    },
    /** 確認した変更で更新する。 */
    confirm: () => {
      if (changes !== null) mutation.mutate(changes);
    },
  };
}

/**
 * 設定の更新の確認。
 * 変更前と変更後の内容（`children`）と、更新の失敗を示す。
 */
export function TargetUpdateConfirmation({
  operation: { mutation, cancel, confirm },
  fieldLabels,
  children,
}: Readonly<{
  operation: {
    mutation: { isPending: boolean; error: Error | null };
    cancel: () => void;
    confirm: () => void;
  };
  fieldLabels: Readonly<Record<string, string>>;
  children: ReactNode;
}>) {
  const messages = useMessages();
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={mutation.isPending} onPress={cancel}>
            {messages.form.edit}
          </Button>
          <Button isPending={mutation.isPending} onPress={confirm}>
            {messages.form.commit}
          </Button>
        </>
      }
    >
      {children}
      {mutation.error !== null && (
        <ProblemMessage error={mutation.error} fieldLabels={fieldLabels} />
      )}
    </ConfirmationPanel>
  );
}

/**
 * 使われていない評価軸・パッケージの完全削除の区画。
 * 取り消せないため確認してから今の`version`を付けて送り、削除したら管理対象の一覧へ移って完了を示す。
 * 使われている対象の削除の失敗（`*_IN_USE`）では、代わりに利用を停止するよう案内する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用停止再開完全削除
 */
export function TargetDeletion({
  path,
  expectedVersion,
  type,
}: Readonly<{
  path: string;
  expectedVersion: number;
  type: "EVALUATION_CRITERION" | "POINT_PACKAGE";
}>) {
  const messages = useMessages();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const deletion = useMutation({
    mutationFn: () =>
      requestApi<void>(
        `${path}?${new URLSearchParams({ expectedVersion: String(expectedVersion) })}`,
        {
          method: "DELETE",
        },
      ),
    onSuccess: async () => {
      // 削除した対象は取得し直すと見つからないため、取得し直す前に一覧へ移る。
      // 削除した対象の未保存の入力は残す意味がないため、破棄の確認を省く。
      await navigate({ to: "/settings/managed", search: { deleted: type }, ignoreBlocker: true });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const isInUse =
    deletion.error instanceof ApiError &&
    (deletion.error.code === "EVALUATION_CRITERION_IN_USE" ||
      deletion.error.code === "POINT_PACKAGE_IN_USE");
  return (
    <ProfileSection title={messages.targetDeletion.title}>
      <RowList>
        <Row
          end={
            <ConfirmActionButton
              label={messages.targetDeletion.delete}
              triggerLabel={messages.targetDeletion.delete}
              title={messages.targetDeletion.titles[type]}
              description={messages.targetDeletion.confirm}
              isPending={deletion.isPending}
              onConfirm={() => deletion.mutate()}
            />
          }
        >
          {messages.targetDeletion.descriptions[type]}
        </Row>
      </RowList>
      {deletion.isError && (
        <ProblemMessage error={deletion.error}>
          {isInUse && <p>{messages.targetDeletion.inUseHint}</p>}
        </ProblemMessage>
      )}
    </ProfileSection>
  );
}
