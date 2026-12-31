/**
 * Open CollectiveのGraphQL APIの応答の型と、寄付の読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Open Collective」
 * @see https://docs.opencollective.com/help/contributing/development/api
 * @see ./crawl.test.ts
 */
import type { Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { nextMonth } from "../common/period.ts";

const API = "https://api.opencollective.com/graphql/v2";
/** 1回に読める件数の上限。 */
const PAGE_SIZE = 1000;

/** 寄付のうち、使う項目。 */
export type Donation = {
  id: string;
  createdAt: string;
  isRefunded: boolean;
  amountInHostCurrency: { valueInCents: number; currency: string };
  fromAccount: {
    id: string;
    slug: string;
    isIncognito: boolean;
    /** 登録せずに寄付した人か。団体には、項目がない。 */
    isGuest?: boolean;
    socialLinks: { type: string; url: string }[];
  };
  toAccount: { id: string; slug: string; repositoryUrl: string | null };
};

const QUERY = `
  query Donations($dateFrom: DateTime!, $dateTo: DateTime!, $limit: Int!, $offset: Int!) {
    transactions(
      host: { slug: "opensource" }
      type: CREDIT
      kind: [CONTRIBUTION]
      isRefund: false
      dateFrom: $dateFrom
      dateTo: $dateTo
      limit: $limit
      offset: $offset
      orderBy: { field: CREATED_AT, direction: ASC }
    ) {
      nodes {
        id
        createdAt
        isRefunded
        amountInHostCurrency { valueInCents currency }
        fromAccount { id slug isIncognito socialLinks { type url } ... on Individual { isGuest } }
        toAccount { id slug repositoryUrl }
      }
    }
  }
`;

/** Open Collectiveを読むクライアントの設定を返す。 */
export function clientOptions(token: string | undefined): Parameters<typeof createClient>[0] {
  return {
    // 上限は、トークンがなければ1分に10回、あれば100回。
    requestsPerSecond: token ? 1 : 1 / 7,
    headers: (): Record<string, string> => (token ? { "Personal-Token": token } : {}),
  };
}

/** 1か月（UTC）の寄付を、すべて返す。 */
export async function readDonations(client: Client, month: string): Promise<Donation[]> {
  // 期間は、両端を含む。
  const dateFrom = `${month}-01T00:00:00.000Z`;
  const dateTo = new Date(Date.parse(`${nextMonth(month)}-01T00:00:00Z`) - 1).toISOString();
  const donations = new Map<string, Donation>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const variables = { dateFrom, dateTo, limit: PAGE_SIZE, offset };
    const { transactions } = await client.graphql<{ transactions: { nodes: Donation[] } }>(
      API,
      QUERY,
      variables,
    );
    for (const donation of transactions.nodes) {
      const { currency } = donation.amountInHostCurrency;
      if (currency !== "USD") {
        throw new CommandError(`Open Collectiveが、ドル以外の金額を返しました: ${currency}`);
      }
      donations.set(donation.id, donation);
    }
    if (transactions.nodes.length < PAGE_SIZE) return [...donations.values()];
  }
}
