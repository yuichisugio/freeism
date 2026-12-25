import type { ExternalAccount } from "../../domain/accounts-links/external-account";
import {
  type ClaimRecipients,
  type ClaimSummary,
  type ClaimTarget,
  claimRecipientsOf,
  claimValidationHashOf,
  isClaimable,
  summarizeClaim,
} from "../../domain/claims/claim";
import type { AccountKey, AccountState } from "../../domain/points/point-account-plan";
import { rethrowAccountsFailure } from "../accounts-connections/accounts-dependency-failure";
import type { AccountsConnectionRepository } from "../ports/accounts-connection-repository";
import type { AccountsGateway } from "../ports/accounts-gateway";
import type { AccountsLink, AccountsLinkRepository } from "../ports/accounts-link-repository";
import type { ClaimRepository } from "../ports/claim-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 受領の確認と確定の計画が使う依存。
 */
export interface ClaimPlanningDependencies {
  links: AccountsLinkRepository;
  connections: Pick<AccountsConnectionRepository, "findActiveSecret">;
  gateway: AccountsGateway;
  claims: ClaimRepository;
  clock: () => number;
}

/**
 * 本人の連携と、Accountsから取得した最新の外部アカウント一覧。
 * `accountsOrigin`は、連携の接続先のoriginとする。
 */
export interface ClaimSource {
  link: AccountsLink;
  accountsOrigin: string;
  externalAccounts: ExternalAccount[];
}

/**
 * 計画した受領。
 * `targets`は受領できる対象を処理の順に持ち、`summaries`は評価軸ごとの集計、`validationHash`は確認内容の検証値とする。
 */
export interface PlannedClaim {
  targets: ClaimTarget[];
  summaries: ClaimSummary[];
  validationHash: string;
  accounts: Map<AccountKey, AccountState>;
  latestPositionAt: number;
}

/**
 * 指定した連携が、認証した本人のAccounts連携で、接続先が利用可能であることを確かめ、Accountsから最新の外部アカウント一覧を取得する。
 * 本人の連携でなければ`ACCOUNTS_LINK_NOT_FOUND`、接続先が利用可能でなければ`ACCOUNTS_CONNECTION_NOT_ACTIVE`とする。
 * Accountsとのやり取りの失敗は、業務の失敗に替えて投げる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領資格とaccounts一覧の照合
 */
export async function fetchClaimSource(
  { links, connections, gateway }: ClaimPlanningDependencies,
  { userId, accountsLinkId }: { userId: string; accountsLinkId: string },
): Promise<ClaimSource> {
  const link = await links.findOwned(userId, accountsLinkId);
  if (link === null) throw new UsecaseError("ACCOUNTS_LINK_NOT_FOUND");
  const connection = await connections.findActiveSecret(link.connectionId);
  if (connection === null) throw new UsecaseError("ACCOUNTS_CONNECTION_NOT_ACTIVE");
  const externalAccounts = await gateway
    .openSession(connection)
    .listExternalAccounts(link.accountsUserId)
    .catch(rethrowAccountsFailure);
  return { link, accountsOrigin: connection.origin, externalAccounts };
}

/**
 * 一覧と連携から作った宛先で、本人`userId`が受領できる未受領の対象を計画する。
 * 採用されていない直接入力と、今は採用されていない代用評価の組は除く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動受領と再実行
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領の処理順と確定
 */
export async function planClaim(
  { claims, clock }: Pick<ClaimPlanningDependencies, "claims" | "clock">,
  { userId, recipients }: { userId: string; recipients: ClaimRecipients },
): Promise<PlannedClaim> {
  const { targets, accounts, latestPositionAt } = await claims.findClaimSnapshot(
    userId,
    recipients,
  );
  const now = clock();
  const claimable = targets.filter((target) => isClaimable(target, now));
  const summaries = summarizeClaim(claimable);
  return {
    targets: claimable,
    summaries,
    validationHash: await claimValidationHashOf(claimable, summaries),
    accounts,
    latestPositionAt,
  };
}

/**
 * 取得した一覧と連携から、受領で照合する宛先を作る。
 */
export function recipientsOfSource({
  link,
  accountsOrigin,
  externalAccounts,
}: ClaimSource): ClaimRecipients {
  return claimRecipientsOf(externalAccounts, {
    accountsOrigin,
    accountsUserId: link.accountsUserId,
  });
}
