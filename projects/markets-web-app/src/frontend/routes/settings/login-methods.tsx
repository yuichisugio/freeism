import { Button } from "@heroui/react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { KeyRound, Plus } from "lucide-react";

import { LOGIN_PROVIDER_IDS } from "../../../shared/contracts/auth.ts";
import { authClient, callAuth } from "../../auth/auth-client.ts";
import { DateTime } from "../../components/date-time.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { useOneTimeSearch } from "../../components/one-time-search.ts";
import { Panel, Section } from "../../components/panel.tsx";
import { QueryResult } from "../../components/query-result.tsx";
import {
  LinkResult,
  linkResultSearchSchema,
  useStartLink,
} from "../../components/settings/link-account.tsx";
import { SettingsPage } from "../../components/settings/settings-layout.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";

export const Route = createFileRoute("/settings/login-methods")({
  staticData: { access: "user", navigationPath: "/settings" },
  validateSearch: linkResultSearchSchema,
  component: LoginMethodsScreen,
});

const PROVIDER_NAMES = {
  google: "Google",
  github: "GitHub",
} satisfies Record<(typeof LOGIN_PROVIDER_IDS)[number], string>;

/** 本人のログイン手段。標準の一覧から、連携の行を除く。 */
const loginMethodsQuery = queryOptions({
  queryKey: ["auth", "login-methods"],
  queryFn: async () => {
    const accounts = await callAuth(authClient.listAccounts());
    return accounts.flatMap(({ id, providerId, createdAt }) => {
      const provider = LOGIN_PROVIDER_IDS.find((loginProvider) => loginProvider === providerId);
      return provider ? [{ id, provider, addedAt: new Date(createdAt).toISOString() }] : [];
    });
  },
});

/**
 * ログイン手段の一覧と追加。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
function LoginMethodsScreen() {
  const { pages, loginMethods: messages } = useMessages(settingsMessages);
  const loginMethods = useQuery(loginMethodsQuery);
  // PRプレビューでは、stagingのcallbackを通って開始元へ戻すため、originを付ける。
  const search = useOneTimeSearch(Route.useSearch());
  const link = useStartLink(`${location.origin}/settings/login-methods`);
  return (
    <SettingsPage title={pages.loginMethods}>
      {/* 次の操作を始めたら、前の結果は表示しない。 */}
      {link.isIdle && (
        <LinkResult
          linkedMessage={messages.added}
          linkedToOtherMessage={messages.linkedToOther}
          result={search}
        />
      )}
      <QueryResult query={loginMethods}>
        {(items) => (
          <ul
            aria-label={pages.loginMethods}
            className="bg-surface-secondary divide-separator divide-y rounded-3xl"
          >
            {items.map(({ id, provider, addedAt }) => (
              <li className="flex items-center gap-3 px-4 py-3" key={id}>
                <KeyRound aria-hidden="true" className="text-muted size-5 shrink-0" />
                <div>
                  <p className="font-semibold">{PROVIDER_NAMES[provider]}</p>
                  <p className="text-muted text-[13px]">
                    {messages.addedAt} <DateTime value={addedAt} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryResult>
      <Section title={messages.add}>
        <Panel>
          <p>{messages.addNote}</p>
          {link.error && <FailureNotice error={link.error} />}
          <div className="flex flex-wrap gap-2">
            {LOGIN_PROVIDER_IDS.map((provider) => (
              <Button
                aria-label={messages.addProvider(PROVIDER_NAMES[provider])}
                isDisabled={link.isPending && link.variables !== provider}
                isPending={link.isPending && link.variables === provider}
                key={provider}
                onPress={() => link.mutate(provider)}
                variant="outline"
              >
                <Plus aria-hidden="true" />
                {PROVIDER_NAMES[provider]}
              </Button>
            ))}
          </div>
        </Panel>
      </Section>
    </SettingsPage>
  );
}
