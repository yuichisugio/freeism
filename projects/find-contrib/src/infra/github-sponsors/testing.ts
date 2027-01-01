/**
 * テスト用の偽のGitHub Sponsors。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import { user } from "../github/testing.ts";
import type { Account, Sponsorship } from "./api.ts";

/** 名前ごとに、いつも同じ番号のアカウントを作る。 */
export const account = (login: string, __typename = "User"): Account =>
  user(login, __typename) as Account;

/** 続いている毎月の支援を作る。 */
export const sponsorship = (
  sponsor: string | null,
  createdAt: string,
  changes: Partial<Sponsorship> = {},
): Sponsorship => ({
  createdAt,
  isActive: true,
  isOneTimePayment: false,
  tierSelectedAt: null,
  sponsorEntity: sponsor === null ? null : account(sponsor),
  ...changes,
});

export type FakeSponsorable = {
  /** 支援を受け取れるようにしているか。 */
  listed?: boolean;
  type?: string;
  sponsorships?: Sponsorship[];
};

export type FakeGithub = {
  /** アカウントの名前ごとの、支援の受け取り。 */
  accounts?: Record<string, FakeSponsorable>;
  /** リポジトリの名前ごとの、資金の窓口。 */
  repositories?: Record<string, { platform: string; url: string }[]>;
  /** sponsorablesの1ページの件数。 */
  listSize?: number;
};

/** GitHub Sponsorsの窓口を作る。 */
export const sponsorsLink = (login: string) => ({
  platform: "GITHUB",
  url: `https://github.com/${login}`,
});

/** 偽のGitHubが受けた、1回の問い合わせ。 */
type Request = { name: string; variables: Record<string, unknown> };

/** 件数の位置で続きを読む一覧を返す。 */
function page<T>(items: T[], size: number, after: string | null) {
  const start = Number(after ?? 0);
  const end = start + size;
  return {
    pageInfo: { hasNextPage: items.length > end, endCursor: String(end) },
    nodes: items.slice(start, end),
  };
}

/**
 * 偽のfetchと、受けた問い合わせの記録を返す。
 * dataは、あとから書き換えると、次の応答に反映される。
 */
export function fakeSponsors(data: FakeGithub): { fetch: typeof fetch; requests: Request[] } {
  const requests: Request[] = [];
  const find = (login: string) => {
    const found = Object.entries(data.accounts ?? {}).find(
      ([name]) => name.toLowerCase() === login.toLowerCase(),
    );
    if (!found) return null;
    const [name, source] = found;
    const { listed = true, type = "User", sponsorships = [] } = source;
    return {
      ...account(name, type),
      hasSponsorsListing: listed,
      listed,
      sponsorships,
    };
  };
  const answers: Record<string, (variables: any) => unknown> = {
    Repository: ({ owner, name }) => {
      const full = `${owner}/${name}`;
      const links = data.repositories?.[full];
      return { repository: links ? { owner: { login: owner }, fundingLinks: links } : null };
    },
    Account: ({ login }) => {
      const found = find(login);
      if (!found) return { repositoryOwner: null };
      const { listed: _listed, sponsorships: _sponsorships, ...rest } = found;
      return { repositoryOwner: rest };
    },
    Sponsorships: ({ login, after }) => {
      const found = find(login);
      return {
        repositoryOwner: found && {
          sponsorshipsAsMaintainer: page(found.sponsorships, 100, after),
        },
      };
    },
    Sponsorables: ({ after }) => {
      const listed = Object.keys(data.accounts ?? {})
        .map((login) => find(login)!)
        .filter((one) => one.listed);
      const { pageInfo, nodes } = page(listed, data.listSize ?? 100, after);
      return {
        sponsorables: {
          pageInfo,
          nodes: nodes.map(({ __typename, login, databaseId, sponsorships }) => ({
            __typename,
            login,
            databaseId,
            sponsorshipsAsMaintainer: page(sponsorships, 100, null),
          })),
        },
      };
    },
  };
  const send = async (_input: string | URL | globalThis.Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(init!.body as string);
    const name = /query (\w+)/.exec(query)![1]!;
    requests.push({ name, variables });
    return Response.json({ data: answers[name]!(variables) });
  };
  return { fetch: send as typeof fetch, requests };
}
