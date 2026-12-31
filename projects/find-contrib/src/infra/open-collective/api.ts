/**
 * Open CollectiveのGraphQL APIの応答の型と、寄付と管理者の読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Open Collective」
 * @see https://docs.opencollective.com/help/contributing/development/api
 * @see ./crawl.test.ts
 */
import type { Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { nextMonth } from "../common/period.ts";

const API = "https://api.opencollective.com/graphql/v2";
/** 全体を読むときの預かり先。OSS向けの資金を預かる団体。 */
export const HOST = "opensource";
/** 1回に読める寄付の件数の上限。 */
const DONATIONS_PAGE_SIZE = 1000;
/** 1回に読む寄付先の件数。 */
const RECIPIENTS_PAGE_SIZE = 100;

// --------------------------------------------------
// 応答のうち、使う項目
// --------------------------------------------------

type SocialLinks = { type: string; url: string }[];

export type Donation = {
  id: string;
  createdAt: string;
  isRefunded: boolean;
  /** 預かり先の通貨の金額。 */
  amountInHostCurrency: { valueInCents: number; currency: string };
  /** お金を預かった団体。 */
  host: { slug: string } | null;
  fromAccount: {
    id: string;
    slug: string;
    isIncognito: boolean;
    /** 登録せずに寄付した人か。団体には、項目がない。 */
    isGuest?: boolean;
    socialLinks: SocialLinks;
  };
  toAccount: { id: string; slug: string; repositoryUrl: string | null };
};

/** 寄付先と、その管理者。 */
export type Recipient = {
  id: string;
  slug: string;
  repositoryUrl: string | null;
  /** 今の預かり先。預ける先のない団体には、項目がない。 */
  host?: { slug: string } | null;
  members: {
    nodes: { since: string; account: { id: string; slug: string; socialLinks: SocialLinks } }[];
  };
};

// --------------------------------------------------
// 問い合わせ
// --------------------------------------------------

const DONATIONS = `
  query Donations(
    $host: AccountReferenceInput
    $account: [AccountReferenceInput!]
    $dateFrom: DateTime!
    $dateTo: DateTime!
    $limit: Int!
    $offset: Int!
  ) {
    transactions(
      host: $host
      account: $account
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
        host { slug }
        fromAccount { id slug isIncognito socialLinks { type url } ... on Individual { isGuest } }
        toAccount { id slug repositoryUrl }
      }
    }
  }
`;

const RATES = `
  query Rates($requests: [CurrencyExchangeRateRequest!]!) {
    currencyExchangeRate(requests: $requests) { fromCurrency value }
  }
`;

const RECIPIENT_FIELDS = `
  id
  slug
  repositoryUrl
  ... on AccountWithHost { host { slug } }
  members(role: [ADMIN], accountType: [INDIVIDUAL], limit: 100) {
    nodes { since account { id slug socialLinks { type url } } }
  }
`;

const RECIPIENT = `
  query Recipient($slug: String!) {
    account(slug: $slug, throwIfMissing: false) { ${RECIPIENT_FIELDS} }
  }
`;

const RECIPIENTS = `
  query Recipients($host: [AccountReferenceInput!], $limit: Int!, $offset: Int!) {
    accounts(
      host: $host
      type: [COLLECTIVE]
      limit: $limit
      offset: $offset
      orderBy: { field: CREATED_AT, direction: ASC }
    ) {
      nodes { ${RECIPIENT_FIELDS} }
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

// --------------------------------------------------
// 読み方
// --------------------------------------------------

/** 最後のページまで、size件ずつ読んで返す。 */
async function readPages<T>(
  size: number,
  read: (page: { limit: number; offset: number }) => Promise<T[]>,
): Promise<T[]> {
  const found: T[] = [];
  for (let offset = 0; ; offset += size) {
    const nodes = await read({ limit: size, offset });
    found.push(...nodes);
    if (nodes.length < size) return found;
  }
}

/** 通貨ごとの、日時dateにドルへ換算するレートを返す。 */
async function readRates(
  client: Client,
  currencies: string[],
  date: string,
): Promise<Map<string, number>> {
  if (currencies.length === 0) return new Map();
  const { currencyExchangeRate } = await client.graphql<{
    currencyExchangeRate: { fromCurrency: string; value: number }[];
  }>(API, RATES, {
    requests: currencies.map((fromCurrency) => ({ fromCurrency, toCurrency: "USD", date })),
  });
  return new Map(currencyExchangeRate.map(({ fromCurrency, value }) => [fromCurrency, value]));
}

/**
 * 1か月（UTC）の寄付を、金額をドルに直して、すべて返す。
 * slugがあれば、その寄付先への寄付を、預かり先を問わず読む。
 * なければ、HOSTが預かる寄付を読む。
 */
export async function readDonations(
  client: Client,
  month: string,
  slug?: string,
): Promise<Donation[]> {
  // 期間は、両端を含む。
  const dateFrom = `${month}-01T00:00:00.000Z`;
  const dateTo = new Date(Date.parse(`${nextMonth(month)}-01T00:00:00Z`) - 1).toISOString();
  const scope = slug === undefined ? { host: { slug: HOST } } : { account: [{ slug }] };
  const donations = await readPages(DONATIONS_PAGE_SIZE, async (page) => {
    const { transactions } = await client.graphql<{ transactions: { nodes: Donation[] } }>(
      API,
      DONATIONS,
      { ...scope, dateFrom, dateTo, ...page },
    );
    return transactions.nodes;
  });

  const currencies = new Set(donations.map((one) => one.amountInHostCurrency.currency));
  currencies.delete("USD");
  const rates = await readRates(client, [...currencies], dateFrom);
  return donations.map((donation) => {
    const { valueInCents, currency } = donation.amountInHostCurrency;
    const rate = rates.get(currency) ?? 1;
    return {
      ...donation,
      amountInHostCurrency: { valueInCents: Math.round(valueInCents * rate), currency: "USD" },
    };
  });
}

/**
 * 名前で指定した寄付先と、その管理者を返す。
 * なければ、エラーを投げる。
 */
export async function readRecipient(client: Client, slug: string): Promise<Recipient> {
  const { account } = await client.graphql<{ account: Recipient | null }>(API, RECIPIENT, { slug });
  if (!account) {
    throw new CommandError(
      `対象のファイルのopenCollectiveに、Open Collectiveにない名前があります: ${slug}`,
    );
  }
  return account;
}

/** HOSTの寄付先と、その管理者を、すべて返す。 */
export function readRecipients(client: Client): Promise<Recipient[]> {
  return readPages(RECIPIENTS_PAGE_SIZE, async (page) => {
    const { accounts } = await client.graphql<{ accounts: { nodes: Recipient[] } }>(
      API,
      RECIPIENTS,
      { host: [{ slug: HOST }], ...page },
    );
    return accounts.nodes;
  });
}
