import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";

import type {
  AccountReopeningPreview,
  ReopenedAccount,
} from "../../../shared/contracts/account-reopening";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { requestApi } from "../../api/api-client";
import { reloadDocument } from "../../auth/accounts";
import { Amount } from "../../components/amount";
import { DataTable } from "../../components/data-table";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice } from "../../components/row-list";
import { SignInGate } from "../../components/sign-in-gate";
import { TargetMark } from "../../components/target-mark";
import { useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";

export const Route = createFileRoute("/account/reopen")({
  component: AccountReopenPage,
});

/**
 * 再開の確認の取得。
 */
const reopeningPreviewQueryOptions = apiQueryOptions<SuccessBody<AccountReopeningPreview>>({
  path: "/me/reopening/preview",
  access: "session",
});

/**
 * 退会済みのアカウントの再開画面。
 * 引き継ぐ残高・累計評価額と、プロフィール・設定の再登録と未受領分の受領の手順を表示する。
 * 本人が確定したら再開し、画面全体を読み込み直してホームを表示する。
 * 確定は同じ要求を送り直しても二重に反映しないため、`Idempotency-Key`を付けずに送る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ./reopen.test.tsx
 */
function AccountReopenPage() {
  const messages = useMessages();
  return <SignInGate title={messages.reopen.title}>{() => <ReopenConfirmation />}</SignInGate>;
}

/**
 * 再開の確認と確定。
 */
function ReopenConfirmation() {
  const messages = useMessages();
  const router = useRouter();
  const preview = useQuery(reopeningPreviewQueryOptions);
  const reopen = useMutation({
    mutationFn: () => requestApi<SuccessBody<ReopenedAccount>>("/me/reopening", { method: "POST" }),
    onSuccess: () => reloadDocument(router, "/"),
  });

  return (
    <PageLayout
      title={messages.reopen.title}
      width="centered"
      subtitle={<p className="text-muted">{messages.reopen.description}</p>}
    >
      <LoadState
        query={preview}
        isEmpty={({ data }) => data.points.length === 0}
        empty={<EmptyNotice>{messages.reopen.empty}</EmptyNotice>}
      >
        {({ data }) => (
          <DataTable
            label={messages.reopen.title}
            columns={[
              { label: messages.reopen.criterion },
              { label: messages.reopen.balance, isNumber: true },
              { label: messages.reopen.evaluationTotal, isNumber: true },
            ]}
            rows={data.points.map((point) => ({
              key: point.evaluationCriterionId,
              cells: [
                <span key="criterion" className="flex items-center gap-2.25">
                  <TargetMark
                    type="criterion"
                    id={point.evaluationCriterionId}
                    name={point.name}
                    size="sm"
                  />
                  <span className="wrap-anywhere">{point.name}</span>
                </span>,
                <span key="balance" className="font-semibold">
                  <Amount value={point.balance} />
                </span>,
                <Amount key="evaluationTotal" value={point.evaluationTotal} />,
              ],
            }))}
          />
        )}
      </LoadState>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        <li>{messages.reopen.profileReset}</li>
        <li>{messages.reopen.receiptAfterReopen}</li>
      </ul>
      {reopen.isError && <ProblemMessage error={reopen.error} />}
      <Button
        fullWidth
        size="lg"
        isDisabled={preview.data === undefined}
        isPending={reopen.isPending}
        onPress={() => reopen.mutate()}
      >
        {messages.reopen.confirm}
      </Button>
    </PageLayout>
  );
}
