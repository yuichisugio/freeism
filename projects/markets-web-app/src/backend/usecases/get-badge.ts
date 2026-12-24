import type { AccountsConnectionRepository } from "./ports/accounts-connection-repository.ts";
import type { DeclaredAccountRepository } from "./ports/declared-account-repository.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import { findSettledWinner } from "./settlement-winners.ts";

interface BadgeDependencies {
  settlementViews: SettlementViewRepository;
  accountsConnections: AccountsConnectionRepository;
  declaredAccounts: DeclaredAccountRepository;
}

/**
 * 利用者がオークションで落札したことを示す、バッジの文を返す。
 * 複数回落札していれば、最も新しい落札を使う。
 * 落札の記録がなければ`null`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開api--shieldsioのバッジ
 */
export async function getBadge(
  dependencies: BadgeDependencies,
  { auctionId, winnerUserId }: { auctionId: string; winnerUserId: string },
): Promise<string | null> {
  const settlements = await dependencies.settlementViews.listSettledCandidates(
    auctionId,
    winnerUserId,
  );
  for (const settlement of settlements) {
    const winner = await findSettledWinner(dependencies, settlement, winnerUserId);
    if (!winner) continue;
    const gitHubNames = await listGitHubNames(dependencies, winnerUserId);
    return [
      ...(gitHubNames.length > 0 ? [gitHubNames.join("、")] : []),
      settlement.auctionTitle,
      // 落札者のいる確定した精算は、引き落としの日時を持つ。
      formatUtcMinute(settlement.debitedAt!),
      auctionId,
      `出品者 ${settlement.seller.name}`,
      `落札者 ${winner.name}`,
    ].join(" / ");
  }
  return null;
}

// --------------------------------------------------

/** Accountsで確認した名前をすべて返し、なければ本人が登録した名前を申告として返す。 */
async function listGitHubNames(
  { accountsConnections, declaredAccounts }: BadgeDependencies,
  userId: string,
): Promise<string[]> {
  const connections = await accountsConnections.listByUser(userId);
  const verifiedNames = connections
    .flatMap(({ verifiedAccounts }) => verifiedAccounts ?? [])
    .filter(({ service }) => service === "github")
    .flatMap(({ accountName }) => accountName ?? []);
  if (verifiedNames.length > 0) return verifiedNames;
  return (await declaredAccounts.listByUser(userId))
    .filter(({ service }) => service.toLowerCase() === "github")
    .map(({ accountName }) => `${accountName}（本人の申告）`);
}

/** `YYYY-MM-DD HH:mm UTC`の形にする。 */
function formatUtcMinute(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
