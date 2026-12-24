import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { AppWindow } from "lucide-react";

import type {
  AccountClosurePreview,
  ClosedAccount,
} from "../../../shared/contracts/account-closure";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { ApiError, requestApi } from "../../api/api-client";
import { deviceAccountsQueryOptions, reloadDocument } from "../../auth/accounts";
import { notifySessionChange } from "../../auth/auth-client";
import { ConfirmActionButton } from "../../components/confirm-action-button";
import { FormActions, WarningNotice } from "../../components/confirmation-panel";
import { IconMark } from "../../components/icon-mark";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { Row, RowList } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { ProfileSection } from "../../components/target-display";
import { TargetMark } from "../../components/target-mark";
import { formatMessage, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";

export const Route = createFileRoute("/settings/closure")({
  component: ClosurePage,
});

/**
 * 退会の確認の取得。
 */
const closurePreviewQueryOptions = apiQueryOptions<SuccessBody<AccountClosurePreview>>({
  path: "/me/closure/preview",
  access: "session",
});

// --------------------------------------------------

/**
 * アプリ退会の画面。
 * 削除する情報・保持する記録・連携と外部アプリへの影響を画面の固定の文言で、解除する管理者の所属を退会の確認の結果で表示する。
 * 操作できる最後の全体管理者なら、退会できない理由と、別の全体管理者を先に追加する案内を表示し、退会の操作を出さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ./closure.test.tsx
 */
function ClosurePage() {
  const messages = useMessages();
  return (
    <SettingsLayout title={messages.pageTitles.closure}>
      {(user) => <ClosureView userId={user.id} />}
    </SettingsLayout>
  );
}

/**
 * 退会の確認の内容と、退会の操作。
 * 退会は確認のダイアログの後に送り、同じ要求を送り直しても二重に反映しないため`Idempotency-Key`を付けない。
 * 退会するとサーバーが本人のログインを消すため、ほかのタブへ知らせ、ログアウトと同じく画面全体を読み込み直す。
 * このブラウザにほかのアカウントのログインが残ればアカウントの選択、残らなければ公開のホームへ移る。
 * 確定で最後の全体管理者と分かった（`409 ACCOUNT_CLOSE_LAST_ADMIN`）ら、失敗を示して確認を取り直す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
function ClosureView({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const router = useRouter();
  const queryClient = useQueryClient();
  const preview = useQuery(closurePreviewQueryOptions);
  const close = useMutation({
    mutationFn: async () => {
      const accounts = await queryClient.fetchQuery(deviceAccountsQueryOptions);
      await requestApi<SuccessBody<ClosedAccount>>("/me/closure", { method: "POST" });
      return accounts.some((account) => account.userId !== userId);
    },
    onSuccess: async (remains) => {
      notifySessionChange();
      await reloadDocument(router, remains ? "/account/select" : "/");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "ACCOUNT_CLOSE_LAST_ADMIN") {
        void preview.refetch();
      }
    },
  });
  return (
    <>
      <p className="text-muted">{messages.closure.description}</p>
      <FixedList title={messages.closure.deletedTitle} items={messages.closure.deletedItems} />
      <FixedList title={messages.closure.keptTitle} items={messages.closure.keptItems} />
      <FixedList title={messages.closure.effectsTitle} items={messages.closure.effectItems} />
      <LoadState query={preview}>
        {({ data }) => (
          <>
            <ProfileSection title={messages.closure.adminTitle}>
              {data.adminMemberships.length === 0 ? (
                <p className="text-muted">{messages.closure.adminEmpty}</p>
              ) : (
                <RowList label={messages.closure.adminTitle}>
                  {data.adminMemberships.map((membership) => (
                    <AdminMembershipRow
                      key={`${membership.targetType} ${membership.targetId}`}
                      membership={membership}
                    />
                  ))}
                </RowList>
              )}
            </ProfileSection>
            {close.isError && <ProblemMessage error={close.error} />}
            {data.closable ? (
              <FormActions>
                <ConfirmActionButton
                  label={messages.closure.close}
                  title={messages.closure.confirmTitle}
                  description={messages.closure.confirmDescription}
                  isPending={close.isPending || close.isSuccess}
                  onConfirm={() => close.mutate()}
                />
              </FormActions>
            ) : (
              <WarningNotice title={messages.closure.lastAdmin}>
                {messages.closure.lastAdminDescription}
              </WarningNotice>
            )}
          </>
        )}
      </LoadState>
    </>
  );
}

/**
 * 退会の確認の、固定の文言の一覧の区画。
 */
function FixedList({ title, items }: Readonly<{ title: string; items: readonly string[] }>) {
  return (
    <ProfileSection title={title}>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </ProfileSection>
  );
}

/**
 * 解除する管理者の所属の1行。
 * 全体管理者は対象を持たないため、所属の種類だけを示す。
 */
function AdminMembershipRow({
  membership: { targetType, targetId, name },
}: Readonly<{ membership: AccountClosurePreview["adminMemberships"][number] }>) {
  const messages = useMessages();
  if (targetType === "APP") return <Row>{messages.closure.adminTypes.APP}</Row>;
  return (
    <Row
      mark={
        targetType === "OAUTH_CLIENT" ? (
          <IconMark>
            <AppWindow />
          </IconMark>
        ) : (
          <TargetMark
            type={targetType === "POINT_PACKAGE" ? "package" : "criterion"}
            id={targetId ?? ""}
            name={name ?? ""}
          />
        )
      }
      detail={formatMessage(messages.targets.id, { id: targetId ?? "" })}
    >
      {formatMessage(messages.common.labeledValue, {
        label: messages.closure.adminTypes[targetType],
        value: name ?? "",
      })}
    </Row>
  );
}
