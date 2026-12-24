import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";

import { PROVISIONAL_USER_NAME } from "../../../shared/contracts/auth.ts";
import type { UserProfile } from "../../../shared/contracts/users.ts";
import { apiPath } from "../../api/api-client.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import { Notice } from "../../components/notice.tsx";
import { useOneTimeSearch } from "../../components/one-time-search.ts";
import { QueryResult } from "../../components/query-result.tsx";
import { AccountClosure } from "../../components/settings/account-closure.tsx";
import { ProfileForm } from "../../components/settings/profile-form.tsx";
import { SettingsPage } from "../../components/settings/settings-layout.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { searchText } from "../../search-params.ts";

export const Route = createFileRoute("/settings/")({
  staticData: { access: "user" },
  validateSearch: v.object({ welcome: searchText }),
  component: ProfileSettingsScreen,
});

/**
 * プロフィールの編集と退会。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィール
 */
function ProfileSettingsScreen() {
  const { pages, welcome } = useMessages(settingsMessages);
  const { userId, name } = useViewerUser();
  const search = useOneTimeSearch(Route.useSearch());
  const profile = useQuery(dataQuery<UserProfile>("public", apiPath`/users/${userId}`));
  return (
    <SettingsPage title={pages.profile}>
      {search.welcome && (
        <Notice status="success">
          <p className="font-semibold">{welcome.title}</p>
          {name === PROVISIONAL_USER_NAME && <p>{welcome.provisionalName}</p>}
          <p>{welcome.description}</p>
        </Notice>
      )}
      <QueryResult query={profile}>{(data) => <ProfileForm profile={data} />}</QueryResult>
      <AccountClosure />
    </SettingsPage>
  );
}
