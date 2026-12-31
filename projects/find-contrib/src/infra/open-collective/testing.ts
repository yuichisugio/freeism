/**
 * テスト用の偽のOpen Collective。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import type { Donation } from "./api.ts";

/** 寄付を1件作る。 */
export function donation(
  id: string,
  createdAt: string,
  changes: Partial<Donation> & { cents?: number } = {},
): Donation {
  const { cents = 2000, ...rest } = changes;
  return {
    id,
    createdAt,
    isRefunded: false,
    amountInHostCurrency: { valueInCents: cents, currency: "USD" },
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

/** 偽のfetchと、受けた変数の記録を返す。 */
export function fakeOpenCollective(data: { donations: Donation[] }): {
  fetch: typeof fetch;
  requests: { dateFrom: string; dateTo: string; offset: number }[];
} {
  const requests: { dateFrom: string; dateTo: string; offset: number }[] = [];
  const send = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { variables } = JSON.parse(init!.body as string);
    requests.push(variables);
    // 期間は、両端を含む。
    const found = data.donations
      .filter(({ createdAt }) => createdAt >= variables.dateFrom && createdAt <= variables.dateTo)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
    const nodes = found
      .slice(variables.offset, variables.offset + variables.limit)
      .map((source) => ({ ...source, description: "捨てる説明" }));
    return Response.json({ data: { transactions: { totalCount: found.length, nodes } } });
  };
  return { fetch: send as typeof fetch, requests };
}
