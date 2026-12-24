import { valibotResolver } from "@hookform/resolvers/valibot";
import { Alert, Button, buttonVariants, Card } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import type * as v from "valibot";

import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { userProfilePatchSchema } from "../../../shared/schemas/user-profile";
import { requestApi } from "../../api/api-client";
import { FormActions } from "../../components/confirmation-panel";
import { CopyButton } from "../../components/copy-button";
import { SwitchFormField, TextFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { SwitchList } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { ProfileSection } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { ownProfileQueryOptions } from "../../query/viewer-queries";

export const Route = createFileRoute("/settings/")({
  // 初回登録の後は`welcome=1`で開き、プロフィールの設定とAccounts連携を案内する。
  validateSearch: (search): { welcome?: 1 } => (search.welcome === 1 ? { welcome: 1 } : {}),
  component: SettingsPage,
});

/**
 * プロフィールの設定のフォームの値。
 * 本人のプロフィールの設定APIの本文と同じ入れ子の形とし、評価軸ごとの金額の公開設定は別の画面で扱う。
 */
type ProfileFormValues = v.InferInput<typeof userProfilePatchSchema>;

/**
 * 本人の取得の応答から、フォームの値を作る。
 * 本人の取得は全区画の内容を返すため、基本情報の名前と説明を持つ。
 */
function profileFormOf(profile: UserProfile) {
  const { basicInfo } = profile;
  return {
    isPublic: profile.isPublic,
    basicInfo: {
      isPublic: basicInfo.isPublic,
      name: "name" in basicInfo ? basicInfo.name : "",
      description: "description" in basicInfo ? basicInfo.description : "",
    },
    points: { isPublic: profile.points.isPublic },
    pointPackages: { isPublic: profile.pointPackages.isPublic },
    connections: { isPublic: profile.connections.isPublic },
    history: { isPublic: profile.history.isPublic },
  } satisfies ProfileFormValues;
}

/**
 * 本人の設定の画面（プロフィール）。
 * 初回登録の後に開く画面`NEW_USER_CALLBACK_URL`とする。
 * 自分のプロフィールのURLとコピー、公開プロフィールの確認の導線、表示名・説明・公開設定のフォームを表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自分のプロフィールurl
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./settings.test.tsx
 */
function SettingsPage() {
  const messages = useMessages();
  const { welcome } = Route.useSearch();
  return (
    <SettingsLayout title={messages.settings.profileTab}>
      {(user) => (
        <>
          {welcome === 1 && (
            <Alert status="success">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>{messages.welcome.title}</Alert.Title>
                <Alert.Description>{messages.welcome.description}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}
          <ProfileSettings userId={user.id} />
        </>
      )}
    </SettingsLayout>
  );
}

/**
 * 本人の設定を取得し、プロフィールの設定のフォームを描く。
 */
function ProfileSettings({ userId }: Readonly<{ userId: string }>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <LoadState query={profile}>
      {({ data }) => <ProfileForm key={data.id} userId={userId} profile={data} />}
    </LoadState>
  );
}

/**
 * 表示名・説明・公開設定のフォーム。
 * 入力は本人のプロフィールの設定と共通のValibotの定義で検証し、表示名と説明はNFCへ正規化して送る。
 * 保存した後は、保存した内容を初期値にして未保存の入力をなくす。
 */
function ProfileForm({ userId, profile }: Readonly<{ userId: string; profile: UserProfile }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const form = useForm<ProfileFormValues, unknown, v.InferOutput<typeof userProfilePatchSchema>>({
    resolver: valibotResolver(userProfilePatchSchema),
    defaultValues: profileFormOf(profile),
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  const save = useMutation({
    mutationFn: (body: v.InferOutput<typeof userProfilePatchSchema>) =>
      requestApi<SuccessBody<UserProfile>>(`/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body,
      }),
    onSuccess: ({ data }) => {
      form.reset(profileFormOf(data));
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  return (
    <form
      noValidate
      className="flex flex-col gap-7"
      onSubmit={(event) => void form.handleSubmit((body) => save.mutate(body))(event)}
    >
      <Card>
        <TextFormField
          control={form.control}
          name="basicInfo.name"
          label={messages.userProfile.displayName}
          description={messages.settings.displayNameDescription}
        />
        <TextFormField
          control={form.control}
          name="basicInfo.description"
          label={messages.targets.description}
          description={messages.settings.descriptionDescription}
          multiline
        />
      </Card>
      <ProfileSection title={messages.settings.visibility}>
        <SwitchList>
          <SwitchFormField
            control={form.control}
            name="isPublic"
            label={messages.settings.profilePublic}
          />
          <SwitchFormField
            control={form.control}
            name="basicInfo.isPublic"
            label={messages.settings.basicInfoPublic}
          />
          <SwitchFormField
            control={form.control}
            name="points.isPublic"
            label={messages.settings.pointsPublic}
          />
          <SwitchFormField
            control={form.control}
            name="pointPackages.isPublic"
            label={messages.settings.pointPackagesPublic}
          />
          <SwitchFormField
            control={form.control}
            name="connections.isPublic"
            label={messages.settings.connectionsPublic}
          />
          <SwitchFormField
            control={form.control}
            name="history.isPublic"
            label={messages.settings.historyPublic}
          />
        </SwitchList>
        <p className="text-[13px] text-muted">{messages.settings.sectionVisibilityNote}</p>
      </ProfileSection>
      <ProfileUrlSection userId={userId} isPublic={profile.isPublic} />
      {save.isError && (
        <ProblemMessage
          error={save.error}
          fieldLabels={{
            "basicInfo.name": messages.userProfile.displayName,
            "basicInfo.description": messages.targets.description,
          }}
        />
      )}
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

/**
 * 自分のプロフィールのURLと、公開プロフィールの確認の導線。
 * `isPublic`は保存した公開設定とし、公開プロフィールの表示のされ方を案内する。
 */
function ProfileUrlSection({ userId, isPublic }: Readonly<{ userId: string; isPublic: boolean }>) {
  const messages = useMessages();
  const profileUrl = `${window.location.origin}/user-profile/${encodeURIComponent(userId)}`;
  return (
    <ProfileSection title={messages.settings.profileUrl}>
      <Card>
        <div>
          <p className="font-mono text-[13px] break-all">{profileUrl}</p>
          <p className="mt-1 text-[13px] text-muted">
            {isPublic
              ? messages.settings.publicProfileNotice
              : messages.settings.privateProfileNotice}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton value={profileUrl} label={messages.copy.url} />
          <Link
            to="/user-profile/$userId"
            params={{ userId }}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {messages.settings.viewPublicProfile}
          </Link>
        </div>
      </Card>
    </ProfileSection>
  );
}
