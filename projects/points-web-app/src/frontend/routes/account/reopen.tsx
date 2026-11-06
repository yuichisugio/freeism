import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";

import type {
  AccountReopeningPreview,
  ReopenedAccount,
} from "../../../shared/contracts/account-reopening";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { requestApi } from "../../api/api-client";
import { reloadDocument } from "../../auth/accounts";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { SignInGate } from "../../components/sign-in-gate";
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
    <PageLayout title={messages.reopen.title}>
      <p className="mt-2">{messages.reopen.description}</p>
      <div className="mt-4">
        <LoadState
          query={preview}
          isEmpty={({ data }) => data.points.length === 0}
          empty={<p>{messages.reopen.empty}</p>}
        >
          {({ data }) => (
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th scope="col">{messages.reopen.criterion}</th>
                  <th scope="col" className="text-right">
                    {messages.reopen.balance}
                  </th>
                  <th scope="col" className="text-right">
                    {messages.reopen.evaluationTotal}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.points.map((point) => (
                  <tr key={point.evaluationCriterionId}>
                    <td>{point.name}</td>
                    <td className="text-right font-mono">
                      {formatAmountForDisplay(point.balance)}
                    </td>
                    <td className="text-right font-mono">
                      {formatAmountForDisplay(point.evaluationTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </LoadState>
      </div>
      <ul className="mt-4 list-disc pl-5">
        <li>{messages.reopen.profileReset}</li>
        <li>{messages.reopen.receiptAfterReopen}</li>
      </ul>
      {reopen.isError && (
        <div className="mt-4">
          <ProblemMessage error={reopen.error} />
        </div>
      )}
      <Button
        className="mt-4"
        isDisabled={preview.data === undefined}
        isPending={reopen.isPending}
        onPress={() => reopen.mutate()}
      >
        {messages.reopen.confirm}
      </Button>
    </PageLayout>
  );
}
