/**
 * テスト用の偽のOpen Collective。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import type { Donation, Recipient } from "./api.ts";

/** 寄付を1件作る。 */
export function donation(
  group: string,
  createdAt: string,
  changes: Partial<Donation> & { cents?: number } = {},
): Donation {
  const { cents = 2000, ...rest } = changes;
  return {
    group,
    createdAt,
    isRefunded: false,
    amountInHostCurrency: { valueInCents: cents, currency: "USD" },
    host: { slug: "opensource" },
    fromAccount: {
      id: "erin-id",
      slug: "erin",
      isIncognito: false,
      isGuest: false,
      socialLinks: [],
    },
    toAccount: { id: "hono-id", slug: "hono", repositoryUrl: "https://github.com/honojs/hono" },
    ...rest,
  };
}

/**
 * 寄付先を1件作る。
 * adminsは、管理者の名前と、始めた日時の組。
 */
export function recipient(
  slug: string,
  admins: [slug: string, since: string][],
  changes: Partial<Recipient> = {},
): Recipient {
  return {
    id: `${slug}-id`,
    slug,
    repositoryUrl: null,
    host: { slug: "opensource" },
    members: {
      nodes: admins.map(([name, since]) => ({
        since,
        account: { id: `${name}-id`, slug: name, socialLinks: [] },
      })),
    },
    ...changes,
  };
}

/** 偽のOpen Collectiveが受けた、1回の問い合わせ。 */
type Request = {
  /** 問い合わせの名前。 */
  name: string;
  variables: Record<string, unknown>;
};

/** 偽のfetchと、受けた問い合わせの記録を返す。 */
export function fakeOpenCollective({
  donations = [],
  recipients = [],
  rates = {},
}: {
  donations?: Donation[];
  recipients?: Recipient[];
  /** 通貨ごとの、ドルに換算するレート。 */
  rates?: Record<string, number>;
}): { fetch: typeof fetch; requests: Request[] } {
  const requests: Request[] = [];
  const ratesOf = (asked: { fromCurrency: string }[]) =>
    asked.map(({ fromCurrency }) => ({ fromCurrency, value: rates[fromCurrency] }));
  const answers: Record<string, (variables: any) => unknown> = {
    Donations: ({ dateFrom, dateTo, host, account, offset, limit }) => ({
      transactions: {
        // 期間は、両端を含む。
        nodes: donations
          .filter(({ createdAt }) => createdAt >= dateFrom && createdAt <= dateTo)
          .filter((one) => !host || one.host?.slug === host.slug)
          .filter((one) => !account || one.toAccount.slug === account[0].slug)
          .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(offset, offset + limit)
          .map((source) => ({ ...source, description: "捨てる説明" })),
      },
    }),
    Month: ({ dateFrom, dateTo, host, requests: asked }) => ({
      transactions: {
        totalCount: donations.filter(
          (one) =>
            one.createdAt >= dateFrom && one.createdAt <= dateTo && one.host?.slug === host.slug,
        ).length,
      },
      currencyExchangeRate: ratesOf(asked),
    }),
    Rates: ({ requests: asked }) => ({ currencyExchangeRate: ratesOf(asked) }),
    Recipient: ({ slug }) => ({
      account: recipients.find((one) => one.slug === slug) ?? null,
    }),
    Recipients: ({ host, offset, limit }) => ({
      accounts: {
        nodes: recipients
          .filter((one) => one.host?.slug === host[0].slug)
          .slice(offset, offset + limit),
      },
    }),
  };
  const send = async (_input: string | URL | globalThis.Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(init!.body as string);
    const name = /query (\w+)/.exec(query)![1]!;
    requests.push({ name, variables });
    return Response.json({ data: answers[name]!(variables) });
  };
  return { fetch: send as typeof fetch, requests };
}
