import { Button, Tabs } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";

import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { requestApi } from "../../api/api-client";
import { SwitchFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import {
  PointHistoryPanel,
  type PointHistorySearch,
  pointHistorySearchOf,
} from "../../components/point-history";
import { ProblemMessage } from "../../components/problem-message";
import { SettingsLayout } from "../../components/settings-layout";
import { CriterionLink, FieldList, TargetBadges } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { type OwnPointItem, ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchChoiceOf } from "../../search-params";

/**
 * 本人のポイントと履歴の画面のクエリ。
 * `tab=history`で履歴のタブを開き、履歴の種類・評価軸・ページ・初回履歴IDの絞り込みを持つ。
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
 * 本人のポイントと履歴の画面。
 * 評価軸自体が非公開・停止中でも、本人がポイントを持つ全評価軸の残高・累計評価額と、評価軸ごとの金額の公開設定を表示する。
 * 履歴のタブは、公開設定によらず本人の全履歴を、公開画面と同じ絞り込みとページで表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ./points.test.tsx
 */
function SettingsPointsPage() {
  const messages = useMessages();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SettingsLayout title={messages.settings.pointsTab}>
      {(user) => (
        <OwnProfileLoader userId={user.id}>
          {(profile) => {
            const items = "items" in profile.points ? profile.points.items : [];
            return (
              <Tabs
                selectedKey={search.tab ?? "points"}
                onSelectionChange={(key) =>
                  void navigate({ search: key === "history" ? { tab: "history" } : {} })
                }
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label={messages.settings.pointsTab}>
                    <Tabs.Tab id="points">
                      {messages.userProfile.points}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="history">
                      {messages.userProfile.historyTab}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
                <Tabs.Panel id="points">
                  {!profile.points.isPublic && (
                    <p className="mt-4 text-sm text-muted">
                      {messages.settingsPoints.pointsHiddenNotice}
                    </p>
                  )}
                  <PointVisibilityForm
                    // 評価軸が増えたら、フォームの行と表示の行がずれないよう作り直す。
                    key={items.map((item) => item.evaluationCriterionId).join()}
                    userId={user.id}
                    items={items}
                  />
                </Tabs.Panel>
                <Tabs.Panel id="history">
                  <PointHistoryPanel
                    userId={user.id}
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
                </Tabs.Panel>
              </Tabs>
            );
          }}
        </OwnProfileLoader>
      )}
    </SettingsLayout>
  );
}

/**
 * 本人のプロフィールを取得し、取得した内容で描く。
 */
function OwnProfileLoader({
  userId,
  children,
}: Readonly<{ userId: string; children: (profile: UserProfile) => ReactNode }>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return <LoadState query={profile}>{({ data }) => children(data)}</LoadState>;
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
 * ポイント一覧と、評価軸ごとの残高・累計評価額の公開設定のフォーム。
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
  if (items.length === 0) return <p className="mt-4 text-sm">{messages.settingsPoints.empty}</p>;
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
      className="mt-4 flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          const changed = changedItems(values);
          if (changed.length > 0) save.mutate({ values, changed });
        })(event)
      }
    >
      <ul className="divide-y divide-separator">
        {items.map((item, index) => (
          <li key={item.evaluationCriterionId} className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <CriterionLink id={item.evaluationCriterionId} name={item.name} />
              <TargetBadges status={item.status} />
            </div>
            <FieldList
              fields={[
                [messages.userProfile.balance, amountText(item.balance)],
                [messages.settingsPoints.spendableBalance, amountText(item.spendableBalance)],
                [messages.userProfile.evaluationTotal, amountText(item.evaluationTotal)],
              ]}
            />
            <div className="flex flex-wrap gap-4">
              <SwitchFormField
                control={form.control}
                name={`items.${index}.isBalancePublic`}
                label={formatMessage(messages.settingsPoints.balancePublic, { name: item.name })}
              />
              <SwitchFormField
                control={form.control}
                name={`items.${index}.isEvaluationTotalPublic`}
                label={formatMessage(messages.settingsPoints.evaluationTotalPublic, {
                  name: item.name,
                })}
              />
            </div>
          </li>
        ))}
      </ul>
      {save.isError && <ProblemMessage error={save.error} />}
      {save.isSuccess && !form.formState.isDirty && (
        <output className="block text-sm">{messages.form.saved}</output>
      )}
      <div>
        <Button type="submit" isDisabled={save.isPending}>
          {messages.form.save}
        </Button>
      </div>
    </form>
  );
}

/**
 * 本人の取得で返る金額を、表示する形にする。
 */
function amountText(amount: string | undefined): string | null {
  return amount === undefined ? null : formatAmountForDisplay(amount);
}
