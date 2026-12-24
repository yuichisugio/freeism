import {
  Alert,
  Button,
  buttonVariants,
  Card,
  Chip,
  Label,
  ListBox,
  Select,
  Spinner,
} from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ExternalLink as ExternalLinkIcon, Link as LinkIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { AccountsConnection } from "../../../shared/contracts/accounts-connections";
import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../shared/contracts/auth";
import type { ClaimPreview, ClaimResult } from "../../../shared/contracts/claims";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { ProfileConnectionItem } from "../../../shared/contracts/user-profile";
import { ApiError } from "../../api/api-client";
import { authClient } from "../../auth/auth-client";
import { authRequest } from "../../auth/auth-request";
import { useLinkSocial } from "../../auth/use-link-social";
import { Amount, DeltaAmount } from "../../components/amount";
import { AuthCallbackErrorAlert } from "../../components/auth-callback-error-alert";
import { ConfirmActionButton } from "../../components/confirm-action-button";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
  WarningNotice,
} from "../../components/confirmation-panel";
import { DataTable } from "../../components/data-table";
import { ExternalAccountList } from "../../components/external-accounts";
import { IconMark } from "../../components/icon-mark";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { CriterionLink, FieldList, ProfileSection } from "../../components/target-display";
import { formatDateTime } from "../../i18n/format";
import {
  type AccountsLinkErrorKind,
  formatMessage,
  type Messages,
  useMessages,
} from "../../i18n/messages";
import { API_QUERY_KEY_ROOT, apiQueryOptions } from "../../query/api-query";
import { type PreviewCommit, usePreviewCommit } from "../../query/use-preview-commit";
import { ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchChoiceOf, searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/connections")({
  // 連携の後は、成功を`accountsLinkResult=LINKED`、失敗をBetter Authの`error`で受け取る。
  validateSearch: (search): { accountsLinkResult?: "LINKED"; error?: string } => ({
    accountsLinkResult: searchChoiceOf(search.accountsLinkResult, ["LINKED"]),
    error: searchTextOf(search.error),
  }),
  component: ConnectionsPage,
});

/**
 * この画面の経路。
 * 連携の戻り先に使う。
 */
const CONNECTIONS_PATH = "/settings/connections";

/**
 * 連携先として選べる、有効な接続先の取得。
 * 選択肢は全件を1ページで取得する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携のapi
 */
const activeConnectionsQueryOptions = apiQueryOptions<SuccessBody<AccountsConnection[]>>({
  path: "/accounts-connections",
  body: { status: ["ACTIVE"], pageSize: 100 },
  access: "session",
});

/**
 * 本人の連携の1件。
 * 本人の取得は、連携ID（Accounts連携の標準Account行の`account.id`）を返す。
 */
type OwnConnection = ProfileConnectionItem & { id: string };

/**
 * 受領の確認と確定の本文。
 */
interface ClaimRequest {
  accountsLinkId: string;
}

/**
 * 情報の更新と受け取りの進み具合。
 * `ended`は順番を終えた連携ID、`stoppedOrigins`は取得の失敗で残りの連携へ送らない接続先のoriginとする。
 * 送る順は、有効な接続先の連携の一覧の順から、この2つに当たる連携を除いて決める。
 */
interface ClaimRun {
  ended: readonly string[];
  stoppedOrigins: readonly string[];
}

// --------------------------------------------------

/**
 * callbackの`error`の値から、連携の失敗の種類を決める。
 * stateの失敗とOAuth Proxyの期限切れ・認証元の食い違いは手続きの失敗、別の本人への連携済み、同意の拒否を分け、それ以外は連携できなかったものとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
function accountsLinkErrorKindOf(error: string): AccountsLinkErrorKind {
  if (error.startsWith("state_") || error === "payload_expired" || error === "provider_mismatch") {
    return "ACCOUNTS_LINK_ATTEMPT_INVALID";
  }
  if (error === "account_already_linked_to_different_user") {
    return "ACCOUNTS_USER_LINKED_TO_OTHER_POINTS_USER";
  }
  return error === "access_denied" ? "ACCESS_DENIED" : "ACCOUNTS_UNAVAILABLE";
}

/**
 * Accountsからの情報の取得の失敗か。
 * 取得に失敗した要求は、一覧を更新せず受領もしない。
 */
function isFetchFailure(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    (error.code === "DEPENDENCY_UNAVAILABLE" || error.code === "ACCOUNTS_CLIENT_UNAUTHORIZED")
  );
}

/**
 * 同じ接続先の残りの連携へ送らない失敗か。
 * 不正な応答（502）は連携ごとの問題として次の連携へ進み、それ以外の取得の失敗は接続先の問題として止める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
function stopsSameOrigin(error: unknown): boolean {
  return isFetchFailure(error) && error.status !== 502;
}

// --------------------------------------------------

/**
 * Accounts連携の画面。
 * 連携の開始、callbackの結果、連携の一覧と外部アカウント、情報の更新と受け取り、手動の受け取り、再連携と解除を行う。
 * ホームの受領の案内の移動先とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accountsと連携
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動受領と再実行
 * @see ./connections.test.tsx
 */
function ConnectionsPage() {
  const messages = useMessages();
  return (
    <SettingsLayout title={messages.pageTitles.connections}>
      {(user) => <ConnectionsView userId={user.id} />}
    </SettingsLayout>
  );
}

/**
 * 連携の画面の内容。
 * 連携して戻ったら、有効な接続先の連携ごとに順に受領の確定を送り、再読み込みで繰り返さないよう`accountsLinkResult`をURLから外す。
 * 「情報を更新」も同じ順で送る。
 * 受領本体が確定した（分配・訂正が未完了の応答を含む）か失敗したら、次の連携へ進む。
 * 1つの連携の受け取りが失敗しても次の連携へ進み、不正な応答（502）以外の取得の失敗では、同じ接続先の残りの連携へ送らない。
 */
function ConnectionsView({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { accountsLinkResult, error } = Route.useSearch();
  const [linked] = useState(accountsLinkResult === "LINKED");
  // 解除した回数。
  // 解除するたびに完了の案内を表示し直し、フォーカスを移す。
  const [unlinkCount, setUnlinkCount] = useState(0);
  // 連携して戻ったら、一覧を取得した後に、有効な接続先の連携へ順に送り始める。
  const [run, setRun] = useState<ClaimRun | null>(
    linked ? { ended: [], stoppedOrigins: [] } : null,
  );
  const profile = useQuery(ownProfileQueryOptions(userId));
  const connections = useQuery(activeConnectionsQueryOptions);
  const link = useLinkSocial({
    callbackPath: `${CONNECTIONS_PATH}?accountsLinkResult=LINKED`,
    errorCallbackPath: CONNECTIONS_PATH,
  });

  const profileData = profile.data?.data;
  const items: OwnConnection[] =
    profileData !== undefined && "items" in profileData.connections
      ? profileData.connections.items.filter((item): item is OwnConnection => item.id !== undefined)
      : [];
  const activeConnections = connections.data?.data ?? [];
  const connectionIds = new Map(activeConnections.map(({ origin, id }) => [origin, id]));
  const activeItems = items.filter((item) => connectionIds.has(item.accountsOrigin));
  const criterionNames = new Map(
    profileData !== undefined && "items" in profileData.points
      ? profileData.points.items.map((item) => [item.evaluationCriterionId, item.name])
      : [],
  );
  const isReady = profile.data !== undefined && connections.data !== undefined;
  // 接続先の取得を待ってから送り、使えない接続先の連携へ送らない。
  const queue =
    run === null || !isReady
      ? []
      : activeItems
          .filter(
            (item) =>
              !run.ended.includes(item.id) && !run.stoppedOrigins.includes(item.accountsOrigin),
          )
          .map(({ id }) => id);

  /**
   * 順番の連携の受領本体が確定するか失敗したら、次の連携へ進む。
   * 接続先の取得の失敗なら、同じ接続先の残りの連携へ送らない。
   */
  const endTurn = (item: OwnConnection, failure: unknown) =>
    setRun((current) =>
      current === null
        ? null
        : {
            ended: [...current.ended, item.id],
            stoppedOrigins: stopsSameOrigin(failure)
              ? [...current.stoppedOrigins, item.accountsOrigin]
              : current.stoppedOrigins,
          },
    );

  // 連携の結果のクエリを外し、再読み込みや戻る操作で受け取りを繰り返さない。
  useEffect(() => {
    if (accountsLinkResult !== undefined) {
      void navigate({ to: CONNECTIONS_PATH, search: {}, replace: true });
    }
  }, [accountsLinkResult, navigate]);

  return (
    <>
      {linked && <CompletionNotice title={messages.connections.linked} />}
      {unlinkCount > 0 && (
        <CompletionNotice key={unlinkCount} title={messages.connections.unlinked} />
      )}
      {error !== undefined && (
        <AuthCallbackErrorAlert
          title={messages.connections.linkFailedTitle}
          message={messages.connections.linkErrors[accountsLinkErrorKindOf(error)]}
          code={error}
        />
      )}
      {link.error !== null && <ProblemMessage error={link.error} />}
      <ProfileSection
        title={messages.connections.listTitle}
        action={
          items.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              isDisabled={!isReady || activeItems.length === 0}
              isPending={queue.length > 0}
              onPress={() => setRun({ ended: [], stoppedOrigins: [] })}
            >
              {messages.connections.refresh}
            </Button>
          )
        }
      >
        <LoadState
          query={profile}
          isEmpty={() => items.length === 0}
          empty={<EmptyNotice>{messages.connections.empty}</EmptyNotice>}
        >
          {() => (
            <>
              <p className="text-[13px] text-muted">{messages.connections.refreshDescription}</p>
              <ul aria-label={messages.connections.listTitle} className="flex flex-col gap-3">
                {items.map((item) => {
                  const connectionId = connectionIds.get(item.accountsOrigin);
                  return (
                    <ConnectionEntry
                      key={item.id}
                      userId={userId}
                      item={item}
                      criterionNames={criterionNames}
                      isTurn={queue[0] === item.id}
                      isRunning={queue.length > 0}
                      isSkipped={
                        run !== null &&
                        run.stoppedOrigins.includes(item.accountsOrigin) &&
                        !run.ended.includes(item.id)
                      }
                      isLinkStarting={link.isStarting}
                      onTurnEnd={endTurn}
                      onRelink={
                        connectionId === undefined
                          ? undefined
                          : () => link.start(`${ACCOUNTS_PROVIDER_ID_PREFIX}${connectionId}`)
                      }
                      onUnlinked={() => {
                        setUnlinkCount((count) => count + 1);
                        void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
                      }}
                    />
                  );
                })}
              </ul>
            </>
          )}
        </LoadState>
      </ProfileSection>
      <ProfileSection title={messages.connections.linkTitle}>
        <LoadState
          query={connections}
          isEmpty={({ data }) => data.length === 0}
          empty={<EmptyNotice>{messages.connections.noServices}</EmptyNotice>}
        >
          {({ data }) => (
            <LinkForm
              connections={data}
              isStarting={link.isStarting}
              onLink={(connectionId) => link.start(`${ACCOUNTS_PROVIDER_ID_PREFIX}${connectionId}`)}
            />
          )}
        </LoadState>
      </ProfileSection>
    </>
  );
}

/**
 * 連携する接続先の選択と、連携の開始のボタン。
 * 選んでいなければ、一覧の先頭の接続先とする。
 */
function LinkForm({
  connections,
  isStarting,
  onLink,
}: Readonly<{
  connections: readonly AccountsConnection[];
  isStarting: boolean;
  onLink: (connectionId: string) => void;
}>) {
  const messages = useMessages();
  const [selected, setSelected] = useState<string | null>(null);
  const connectionId = selected ?? connections[0]!.id;
  return (
    <Card>
      <Select
        value={connectionId}
        onChange={(key) => setSelected(key as string)}
        className="w-full"
      >
        <Label>{messages.connections.service}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {connections.map(({ id, displayName, origin }) => {
              const name = formatMessage(messages.common.nameWithId, {
                name: displayName,
                id: origin,
              });
              return (
                <ListBox.Item key={id} id={id} textValue={name}>
                  {name}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              );
            })}
          </ListBox>
        </Select.Popover>
      </Select>
      <p className="text-[13px] text-muted">{messages.connections.linkDescription}</p>
      <FormActions>
        <Button isDisabled={isStarting} onPress={() => onLink(connectionId)}>
          {messages.connections.link}
        </Button>
      </FormActions>
    </Card>
  );
}

// --------------------------------------------------

/**
 * 連携の1件。
 * 接続先・ユーザーID・状態・取得日時・外部アカウントと、Accountsの連携の管理とプロフィールへのリンクを表示する。
 * 有効な接続先なら再連携と手動の受け取りを、どの連携にも解除を表示する。
 * 受け取りは、連携ごとに確定の要求を分けて送り、開き直したときは同じ連携の未完了の確定を再開する。
 * 手動の受け取りは確認してから、情報の更新の順番が来たら確認を経ずに（`validationHash`なしで）確定する。
 * 順番が来たときに送信中（再開・手動の確定）ならその応答を待ち、確認を開いていれば閉じてから送る。
 * 情報の更新の間は、手動の受け取りを押せない。
 * 手動・自動のどちらの確定でも、送信中は分配・訂正の続きと回数の制限の待ちを示す。
 * 受け取りの後は、その確定で受け取った件数と増減の合計を示し、未受領の分が残っていないとは言い切らない。
 * 後から届いた評価や訂正で、同じ連携に新しく受け取れる分が生まれうるためである。
 */
function ConnectionEntry({
  userId,
  item,
  criterionNames,
  isTurn,
  isRunning,
  isSkipped,
  isLinkStarting,
  onTurnEnd,
  onRelink,
  onUnlinked,
}: Readonly<{
  userId: string;
  item: OwnConnection;
  criterionNames: ReadonlyMap<string, string>;
  isTurn: boolean;
  isRunning: boolean;
  isSkipped: boolean;
  isLinkStarting: boolean;
  onTurnEnd: (item: OwnConnection, failure: unknown) => void;
  onRelink: (() => void) | undefined;
  onUnlinked: () => void;
}>) {
  const messages = useMessages();
  // 受け取りの結果と、本人が確認して確定したか。
  // 確認して確定した完了だけ、案内へフォーカスを移す。
  const [result, setResult] = useState<{ data: ClaimResult; confirmed: boolean } | null>(null);
  const operation = usePreviewCommit<ClaimRequest, ClaimPreview, ClaimResult>({
    userId,
    // 連携ごとに未完了の確定を分けて保存し、開き直したときに同じ連携の確定を再開する。
    operationId: `createClaim:${item.id}`,
    previewPath: "/me/claims/preview",
    commitPath: "/me/claims",
    onCompleted: (data, { confirmed }) => {
      setResult({ data, confirmed });
      if (isTurn) onTurnEnd(item, null);
    },
    onCommitFailed: (failure) => {
      setResult(null);
      if (isTurn) onTurnEnd(item, failure);
    },
  });
  const { commit } = operation;
  const unlink = useMutation({
    mutationFn: () => authRequest(authClient.unlinkAccount({ accountId: item.id })),
    onSuccess: onUnlinked,
  });

  // 情報の更新の順番が来たら、確認を経ずに確定を送る。
  // 送信中（再開・手動の確定）ならその応答を待ち、確認を開いていれば閉じてから送る。
  const startTurn = useEffectEvent(() => {
    if (commit.isPending) return;
    if (operation.request !== null) operation.cancel();
    commit.commit({ body: { accountsLinkId: item.id } });
  });
  useEffect(() => {
    if (isTurn) startTurn();
  }, [isTurn]);
  // 受領本体は最初の成功の応答で確定済みのため、分配・訂正の続きを送りながら次の連携へ進む。
  const isFollowingUp = commit.isPending && commit.progress?.completion === "INCOMPLETE";
  const passTurn = useEffectEvent(() => onTurnEnd(item, null));
  useEffect(() => {
    if (isTurn && isFollowingUp) passTurn();
  }, [isTurn, isFollowingUp]);

  return (
    <li className="divide-y divide-separator rounded-3xl border border-border bg-surface *:p-4.5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconMark>
            <LinkIcon />
          </IconMark>
          <h3 className="mr-auto min-w-0 font-semibold wrap-anywhere">
            {item.accountsServiceName}
          </h3>
          <Chip size="sm" color={item.provisionStatus === "PROVIDED" ? "success" : "default"}>
            {messages.connections.statuses[item.provisionStatus ?? "NOT_FETCHED"]}
          </Chip>
        </div>
        <FieldList
          fields={[
            [
              messages.connections.origin,
              <span key="origin" className="font-mono text-[13px]">
                {item.accountsOrigin}
              </span>,
            ],
            [
              messages.connections.accountsUserId,
              <span key="accountsUserId" className="font-mono text-[13px]">
                {item.accountsUserId}
              </span>,
            ],
            [
              messages.connections.fetchedAt,
              item.externalAccountsFetchedAt == null
                ? messages.connections.statuses.NOT_FETCHED
                : formatDateTime(item.externalAccountsFetchedAt),
            ],
          ]}
        />
        {onRelink === undefined && (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{messages.connections.inactive}</Alert.Title>
            </Alert.Content>
          </Alert>
        )}
      </div>
      {item.externalAccounts !== null &&
        (item.externalAccounts.length === 0 ? (
          <p className="text-muted">{messages.connections.externalAccountsEmpty}</p>
        ) : (
          <div className="p-0!">
            <ExternalAccountList accounts={item.externalAccounts} />
          </div>
        ))}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {onRelink !== undefined && (
            <>
              <Button
                isDisabled={isRunning || commit.isPending || operation.request !== null}
                onPress={() => {
                  setResult(null);
                  operation.start({ accountsLinkId: item.id });
                }}
              >
                {messages.connections.claim}
              </Button>
              <Button variant="outline" isDisabled={isLinkStarting} onPress={onRelink}>
                {messages.connections.relink}
              </Button>
            </>
          )}
          <AccountsPageLink href={`${item.accountsOrigin}/account-links`}>
            {messages.connections.accountLinks}
          </AccountsPageLink>
          <AccountsPageLink href={item.accountsProfileUrl}>
            {messages.connections.profile}
          </AccountsPageLink>
          <ConfirmActionButton
            label={messages.connections.unlink}
            triggerLabel={messages.connections.unlink}
            title={messages.connections.unlinkTitle}
            description={messages.connections.unlinkDescription}
            isPending={unlink.isPending}
            isDisabled={commit.isPending}
            onConfirm={() => unlink.mutate()}
          />
        </div>
        {unlink.isError && <ProblemMessage error={unlink.error} />}
        {isSkipped && <p>{messages.connections.skipped}</p>}
        {operation.request !== null ? (
          <ClaimConfirmation operation={operation} />
        ) : (
          operation.commitError !== null && <ClaimFailure error={operation.commitError} />
        )}
        {commit.isPending && (
          <ClaimProgress
            isIncomplete={commit.progress?.completion === "INCOMPLETE"}
            retryWaitSeconds={commit.retryWaitSeconds}
          />
        )}
        {result !== null && !commit.isPending && (
          <ClaimResultNotice
            result={result.data}
            criterionNames={criterionNames}
            focuses={result.confirmed}
          />
        )}
      </div>
    </li>
  );
}

/**
 * Accountsの画面へのリンク。
 * 連携の操作と並べるため、小さなボタンの見た目にし、新しいタブで開く。
 */
function AccountsPageLink({ href, children }: Readonly<{ href: string; children: string }>) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: "ghost", size: "sm" })}
    >
      {children}
      <ExternalLinkIcon aria-hidden="true" size={14} />
    </a>
  );
}

/**
 * 受け取りの送信中の表示。
 * 手動・自動のどちらの確定でも、分配・訂正が未完了の間は自動で続けることを、回数の制限で待つ間は待つ秒数を示す。
 */
function ClaimProgress({
  isIncomplete,
  retryWaitSeconds,
}: Readonly<{ isIncomplete: boolean; retryWaitSeconds: number | null }>) {
  const messages = useMessages();
  return (
    <output className="flex items-center gap-2">
      <Spinner size="sm" aria-label={messages.loadState.loading} />
      {isIncomplete && <span>{messages.connections.incomplete}</span>}
      {retryWaitSeconds !== null && (
        <span>{formatMessage(messages.csv.waitingRetry, { seconds: retryWaitSeconds })}</span>
      )}
    </output>
  );
}

/**
 * 受け取りの失敗。
 * 情報の取得の失敗は、前回取得した情報を表示していて受け取っていないことを、それ以外は受け取れなかったことを示す。
 */
function ClaimFailure({ error }: Readonly<{ error: unknown }>) {
  const messages = useMessages();
  return (
    <div className="flex flex-col gap-1">
      <p>
        {isFetchFailure(error)
          ? messages.connections.fetchFailed
          : messages.connections.claimFailed}
      </p>
      <ProblemMessage error={error} />
    </div>
  );
}

/**
 * 受け取りの結果。
 * その確定で受け取った件数と、評価軸ごとの受け取った額・件数・再分配と訂正による増減の合計を示す。
 * 分配と訂正が完了したことを示し、後から新たに受け取れる分が生まれうることを添える。
 * 本人が確認して確定した結果は、完了の案内としてフォーカスを移し、情報の更新の結果は読み上げだけにする。
 */
function ClaimResultNotice({
  result,
  criterionNames,
  focuses,
}: Readonly<{
  result: ClaimResult;
  criterionNames: ReadonlyMap<string, string>;
  focuses: boolean;
}>) {
  const messages = useMessages();
  const title =
    result.claimedCount === 0
      ? messages.connections.claimedNone
      : formatMessage(messages.connections.claimed, { count: result.claimedCount });
  const details = (
    <div className="mt-1 flex flex-col gap-2">
      {result.byEvaluationCriterion.length > 0 && (
        <ClaimResultTable result={result} criterionNames={criterionNames} messages={messages} />
      )}
      <p>{messages.connections.completed}</p>
    </div>
  );
  return focuses ? (
    <CompletionNotice title={title}>{details}</CompletionNotice>
  ) : (
    <output className="block">
      <Alert status="success">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title>{title}</Alert.Title>
          <Alert.Description>{details}</Alert.Description>
        </Alert.Content>
      </Alert>
    </output>
  );
}

/**
 * 評価軸ごとの、受け取る・受け取った件数の表示。
 */
function countsText(
  row: Readonly<{ positiveCount: number; negativeCount: number; totalCount: number }>,
  messages: Messages,
): string {
  return formatMessage(messages.connections.counts, {
    positive: row.positiveCount,
    negative: row.negativeCount,
    total: row.totalCount,
  });
}

/**
 * 受け取りの結果の、評価軸ごとの表。
 * 評価軸の名前は本人のポイント一覧から引き、見つからなければIDを示す。
 */
function ClaimResultTable({
  result,
  criterionNames,
  messages,
}: Readonly<{
  result: ClaimResult;
  criterionNames: ReadonlyMap<string, string>;
  messages: Messages;
}>) {
  return (
    <DataTable
      label={messages.connections.claimResultTitle}
      columns={[
        { label: messages.connections.criterion },
        { label: messages.connections.claimedAmount, isNumber: true },
        { label: messages.connections.countsTitle, isWideOnly: true },
        { label: messages.connections.distributionDelta, isNumber: true, isWideOnly: true },
      ]}
      rows={result.byEvaluationCriterion.map((row) => ({
        key: row.evaluationCriterionId,
        cells: [
          <CriterionLink
            key="criterion"
            id={row.evaluationCriterionId}
            name={criterionNames.get(row.evaluationCriterionId) ?? row.evaluationCriterionId}
            hasId={false}
          />,
          <DeltaAmount key="claimAmount" value={row.claimAmount} />,
          countsText(row, messages),
          <DeltaAmount key="distributionDelta" value={row.distributionDeltaAmount} />,
        ],
        narrowDetail: (
          <div className="mt-0.5 text-[13px] text-muted">
            <p>{countsText(row, messages)}</p>
            <p>
              {messages.connections.distributionDelta}{" "}
              <DeltaAmount value={row.distributionDeltaAmount} />
            </p>
          </div>
        ),
      }))}
    />
  );
}

/**
 * 手動の受け取りの確認。
 * 元の評価と分配待ちの対象、評価軸ごとの受け取る額・件数・前後の残高を示す。
 * 再分配と訂正による増減は確定の時点で決まるため、確定の後に示すことを添える。
 */
function ClaimConfirmation({
  operation,
}: Readonly<{
  operation: PreviewCommit<ClaimRequest, ClaimPreview, ClaimResult>;
}>) {
  const messages = useMessages();
  const { preview, commit } = operation;
  const names = new Map(
    preview.data?.byEvaluationCriterion.map((row) => [
      row.evaluationCriterionId,
      row.evaluationCriterionName,
    ]),
  );
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={commit.isPending} onPress={operation.cancel}>
            {messages.form.edit}
          </Button>
          <Button
            isDisabled={preview.data === undefined || preview.isPending}
            isPending={commit.isPending}
            onPress={operation.confirm}
          >
            {messages.form.commit}
          </Button>
        </>
      }
    >
      {operation.confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}
      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <ClaimFailure error={preview.error} />}
      {preview.data !== undefined &&
        (preview.data.items.length === 0 ? (
          <p className="text-muted">{messages.connections.claimEmpty}</p>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <h3 className="font-semibold">{messages.connections.claimItemsTitle}</h3>
              <DataTable
                label={messages.connections.claimItemsTitle}
                columns={[
                  { label: messages.connections.criterion },
                  { label: messages.connections.evaluationMonth, isWideOnly: true },
                  { label: messages.history.kind, isWideOnly: true },
                  { label: messages.connections.amount, isNumber: true },
                ]}
                rows={preview.data.items.map((item) => ({
                  key: item.firstLedgerEntryId,
                  cells: [
                    <CriterionLink
                      key="criterion"
                      id={item.evaluationCriterionId}
                      name={names.get(item.evaluationCriterionId) ?? item.evaluationCriterionId}
                      hasId={false}
                    />,
                    item.evaluationMonth,
                    messages.connections.kinds[item.kind],
                    <DeltaAmount key="amount" value={item.currentAmount} />,
                  ],
                  narrowDetail: (
                    <p className="mt-0.5 text-[13px] text-muted">
                      {item.evaluationMonth}・{messages.connections.kinds[item.kind]}
                    </p>
                  ),
                }))}
              />
            </div>
            <div className="flex flex-col gap-2">
              <h3 className="font-semibold">{messages.connections.claimSummaryTitle}</h3>
              <DataTable
                label={messages.connections.claimSummaryTitle}
                columns={[
                  { label: messages.connections.criterion },
                  { label: messages.connections.claimAmount, isNumber: true },
                  { label: messages.connections.countsTitle, isWideOnly: true },
                  { label: messages.connections.balanceBefore, isNumber: true, isWideOnly: true },
                  { label: messages.connections.balanceAfter, isNumber: true, isWideOnly: true },
                ]}
                rows={preview.data.byEvaluationCriterion.map((row) => ({
                  key: row.evaluationCriterionId,
                  cells: [
                    <CriterionLink
                      key="criterion"
                      id={row.evaluationCriterionId}
                      name={row.evaluationCriterionName}
                      hasId={false}
                    />,
                    <DeltaAmount key="claimAmount" value={row.claimAmount} />,
                    countsText(row, messages),
                    <Amount key="balanceBefore" value={row.balanceBefore} />,
                    <Amount key="balanceAfter" value={row.balanceAfter} />,
                  ],
                  narrowDetail: (
                    <div className="mt-0.5 text-[13px] text-muted">
                      <p>{countsText(row, messages)}</p>
                      <p>
                        {messages.connections.balanceBefore} <Amount value={row.balanceBefore} />
                      </p>
                      <p>
                        {messages.connections.balanceAfter} <Amount value={row.balanceAfter} />
                      </p>
                    </div>
                  ),
                }))}
              />
              <p className="text-[13px] text-muted">{messages.connections.distributionNote}</p>
            </div>
          </>
        ))}
      <p className="text-[13px] text-muted">{messages.connections.claimDescription}</p>
      {operation.commitError !== null && <ClaimFailure error={operation.commitError} />}
    </ConfirmationPanel>
  );
}
