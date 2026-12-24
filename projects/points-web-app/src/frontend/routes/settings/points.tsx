import { Alert, Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";

import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { requestApi } from "../../api/api-client";
import { FormActions } from "../../components/confirmation-panel";
import { DataTable } from "../../components/data-table";
import { SwitchFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import {
  PointHistoryPanel,
  type PointHistorySearch,
  pointHistorySearchOf,
} from "../../components/point-history";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { SignInGate } from "../../components/sign-in-gate";
import { CriterionLink, TargetBadges } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { type OwnPointItem, ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchChoiceOf } from "../../search-params";

/**
 * ポイントの公開の画面と、本人の履歴の画面のクエリ。
 * `tab=history`で履歴の画面を開き、履歴の種類・評価軸・ページ・初回履歴IDの絞り込みを持つ。
 */
interface SettingsPointsSearch extends PointHistorySearch {
  tab?: "history";
}

export const Route = createFileRoute("/settings/points")({
  validateSearch: (search): SettingsPointsSearch => ({
    tab: searchChoiceOf(search.tab, ["history"]),
    ...pointHistorySearchOf(search),
  }),
  component: SettingsPointsPage,
});

/**
 * ポイントの公開の画面と、本人の履歴の画面。
 * `tab=history`では、設定の画面の一覧を置かず、サイドバーから開く独立した画面として履歴を表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ./points.test.tsx
 */
function SettingsPointsPage() {
  const messages = useMessages();
  const { tab } = Route.useSearch();
  if (tab === "history") {
    return (
      <SignInGate title={messages.pageTitles.history}>
        {(user) => (
          <PageLayout title={messages.pageTitles.history}>
            <OwnHistory userId={user.id} />
          </PageLayout>
        )}
      </SignInGate>
    );
  }
  return (
    <SettingsLayout title={messages.settings.pointsTab}>
      {(user) => (
        <OwnPointsLoader userId={user.id}>
          {(items, isPublic) => (
            <>
              {!isPublic && (
                <Alert>
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>{messages.settingsPoints.pointsHiddenNotice}</Alert.Title>
                  </Alert.Content>
                </Alert>
              )}
              <PointVisibilityForm
                // 評価軸が増えたら、フォームの行と表示の行がずれないよう作り直す。
                key={items.map((item) => item.evaluationCriterionId).join()}
                userId={user.id}
                items={items}
              />
            </>
          )}
        </OwnPointsLoader>
      )}
    </SettingsLayout>
  );
}

/**
 * 本人の全履歴。
 * 公開設定によらず、公開プロフィールと同じ絞り込みとページで表示する。
 */
function OwnHistory({ userId }: Readonly<{ userId: string }>) {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <OwnPointsLoader userId={userId}>
      {(items) => (
        <PointHistoryPanel
          userId={userId}
          access="session"
          criteria={items}
          search={search}
          onSearchChange={(change) =>
            void navigate({
              search: (previous) => ({ ...previous, ...change }),
              resetScroll: false,
            })
          }
        />
      )}
    </OwnPointsLoader>
  );
}

/**
 * 本人のポイント一覧を取得し、評価軸の一覧と、区画を公開しているかで描く。
 */
function OwnPointsLoader({
  userId,
  children,
}: Readonly<{
  userId: string;
  children: (items: readonly OwnPointItem[], isPublic: boolean) => ReactNode;
}>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <LoadState query={profile}>
      {({ data: { points } }) => children("items" in points ? points.items : [], points.isPublic)}
    </LoadState>
  );
}

/**
 * 評価軸ごとの金額の公開設定のフォームの値。
 */
interface PointVisibilityValues {
  items: {
    evaluationCriterionId: string;
    isBalancePublic: boolean;
    isEvaluationTotalPublic: boolean;
  }[];
}

/**
 * 評価軸ごとの残高・累計評価額の公開設定のフォーム。
 * 評価軸自体が非公開・停止中でも、本人がポイントを持つ全評価軸を並べる。
 * 保存では、公開設定を変えた評価軸だけを送る。
 * 本人のプロフィールの設定APIは1回に100件までのため、変えていない評価軸を送らずに済ませる。
 */
function PointVisibilityForm({
  userId,
  items,
}: Readonly<{ userId: string; items: readonly OwnPointItem[] }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const form = useForm<PointVisibilityValues>({
    defaultValues: {
      items: items.map(({ evaluationCriterionId, isBalancePublic, isEvaluationTotalPublic }) => ({
        evaluationCriterionId,
        isBalancePublic,
        isEvaluationTotalPublic,
      })),
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  const save = useMutation({
    mutationFn: ({
      changed,
    }: {
      values: PointVisibilityValues;
      changed: PointVisibilityValues["items"];
    }) =>
      requestApi<SuccessBody<UserProfile>>(`/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: { points: { items: changed } },
      }),
    // 送った値を初期値にし、保存中に変えた入力は未保存として残す。
    onSuccess: (_data, { values }) => {
      form.reset(values, { keepValues: true });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  if (items.length === 0) return <EmptyNotice>{messages.settingsPoints.empty}</EmptyNotice>;
  /**
   * 公開設定を変えた評価軸を、最後に保存した値（フォームの初期値）と比べて取り出す。
   */
  const changedItems = (values: PointVisibilityValues) =>
    values.items.filter((item, index) => {
      const initial = form.formState.defaultValues?.items?.[index];
      return (
        item.isBalancePublic !== initial?.isBalancePublic ||
        item.isEvaluationTotalPublic !== initial.isEvaluationTotalPublic
      );
    });
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          const changed = changedItems(values);
          if (changed.length > 0) save.mutate({ values, changed });
        })(event)
      }
    >
      <DataTable
        label={messages.settings.pointsTab}
        columns={[
          { label: messages.history.criterion },
          { label: messages.settingsPoints.balanceColumn, isNumber: true },
          { label: messages.settingsPoints.evaluationTotalColumn, isNumber: true },
        ]}
        rows={items.map((item, index) => ({
          key: item.evaluationCriterionId,
          cells: [
            <div key="criterion" className="flex flex-wrap items-center gap-2">
              <CriterionLink id={item.evaluationCriterionId} name={item.name} />
              <TargetBadges status={item.status} />
            </div>,
            <SwitchFormField
              key="balance"
              isLabelHidden
              control={form.control}
              name={`items.${index}.isBalancePublic`}
              label={formatMessage(messages.settingsPoints.balancePublic, { name: item.name })}
            />,
            <SwitchFormField
              key="evaluationTotal"
              isLabelHidden
              control={form.control}
              name={`items.${index}.isEvaluationTotalPublic`}
              label={formatMessage(messages.settingsPoints.evaluationTotalPublic, {
                name: item.name,
              })}
            />,
          ],
        }))}
      />
      {save.isError && <ProblemMessage error={save.error} />}
      {save.isSuccess && !form.formState.isDirty && (
        <output className="block">{messages.form.saved}</output>
      )}
      <FormActions>
        <Button type="submit" isDisabled={save.isPending}>
          {messages.form.save}
        </Button>
      </FormActions>
    </form>
  );
}
