/**
 * GitHub SponsorsのGraphQL APIの問い合わせと、応答の型。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub Sponsors」
 * @see https://docs.github.com/en/graphql/reference/sponsors
 * @see ./crawl.test.ts
 */
import type { Client } from "../common/client.ts";

const API = "https://api.github.com/graphql";
/** 一覧で、1回に読む件数の上限。 */
const PAGE_SIZE = 100;
/** 見られないものを知らせるerrorsの種類。 */
const GONE = ["NOT_FOUND", "FORBIDDEN"];
/** GitHub Sponsorsの窓口のURL。アカウントのURLの形でも返る。 */
const SPONSORS_URL = /^https?:\/\/github\.com\/(?:sponsors\/)?([a-z\d-]+)\/?$/i;

// --------------------------------------------------
// 応答の型
// --------------------------------------------------

export type Account = { __typename: string; login: string; databaseId: number };

export type Sponsorship = {
  createdAt: string;
  /** 今も続いているか。 */
  isActive: boolean;
  isOneTimePayment: boolean;
  /** 今の金額を選んだ日時。分からなければnull。 */
  tierSelectedAt: string | null;
  /** 見られない支援者ならnull。 */
  sponsorEntity: Account | null;
};

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: T[] };

/** 支援先の一覧の1件と、支援の最初のページ。 */
export type ListedAccount = Account & { sponsorshipsAsMaintainer: Page<Sponsorship> };

// --------------------------------------------------
// 問い合わせ
// --------------------------------------------------

const ACCOUNT_FIELDS = `
  __typename
  ... on User { login databaseId }
  ... on Organization { login databaseId }
`;

/** 終わった支援も返るように、activeOnlyをfalseにする。 */
const sponsorships = (after: string) => `
  sponsorshipsAsMaintainer(
    first: ${PAGE_SIZE}
    ${after}
    activeOnly: false
    includePrivate: false
    orderBy: { field: CREATED_AT, direction: ASC }
  ) {
    pageInfo { hasNextPage endCursor }
    nodes {
      createdAt isActive isOneTimePayment tierSelectedAt sponsorEntity { ${ACCOUNT_FIELDS} }
    }
  }
`;

const SPONSORABLES = `
  query Sponsorables($after: String) {
    sponsorables(first: ${PAGE_SIZE}, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ${ACCOUNT_FIELDS} ... on Sponsorable { ${sponsorships("")} } }
    }
  }
`;

const SPONSORSHIPS = `
  query Sponsorships($login: String!, $after: String) {
    repositoryOwner(login: $login) {
      ... on Sponsorable { ${sponsorships("after: $after")} }
    }
  }
`;

const REPOSITORY = `
  query Repository($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      owner { login }
      fundingLinks { platform url }
    }
  }
`;

const ACCOUNT = `
  query Account($login: String!) {
    repositoryOwner(login: $login) { ${ACCOUNT_FIELDS} ... on Sponsorable { hasSponsorsListing } }
  }
`;

// --------------------------------------------------
// 読み方
// --------------------------------------------------

/** 支援を受け取れるアカウントを、支援の最初のページと一緒に、1ページ返す。 */
export async function readSponsorables(
  client: Client,
  after: string | null,
): Promise<Page<ListedAccount>> {
  const { sponsorables } = await client.graphql<{ sponsorables: Page<ListedAccount> }>(
    API,
    SPONSORABLES,
    { after },
    { ignore: GONE },
  );
  // 止められたアカウントは、nullで返る。
  return { ...sponsorables, nodes: sponsorables.nodes.filter(Boolean) };
}

/**
 * アカウントへの支援を、すべて返す。
 * アカウントがなければundefinedを返す。
 */
export async function readSponsorships(
  client: Client,
  login: string,
): Promise<Sponsorship[] | undefined> {
  const found: Sponsorship[] = [];
  for (let after: string | null = null; ;) {
    const response: { repositoryOwner: ListedAccount | null } = await client.graphql(
      API,
      SPONSORSHIPS,
      { login, after },
      { ignore: GONE },
    );
    const { repositoryOwner } = response;
    if (!repositoryOwner) return undefined;
    const { pageInfo, nodes } = repositoryOwner.sponsorshipsAsMaintainer;
    found.push(...nodes);
    if (!pageInfo.hasNextPage) return found;
    after = pageInfo.endCursor;
  }
}

/**
 * リポジトリの所有者と、載せている支援先のうち、支援を受け取れるアカウントを返す。
 * リポジトリがなければundefinedを返す。
 */
export async function readMaintainers(
  client: Client,
  repositoryName: string,
): Promise<Account[] | undefined> {
  const [owner, name] = repositoryName.split("/");
  const { repository } = await client.graphql<{
    repository: {
      owner: { login: string };
      fundingLinks: { platform: string; url: string }[];
    } | null;
  }>(API, REPOSITORY, { owner, name }, { ignore: GONE });
  if (!repository) return undefined;

  const linked = repository.fundingLinks.flatMap(({ platform, url }) =>
    platform === "GITHUB" ? (SPONSORS_URL.exec(url)?.[1] ?? []) : [],
  );
  const logins = new Set([repository.owner.login, ...linked].map((login) => login.toLowerCase()));
  const maintainers: Account[] = [];
  for (const login of logins) {
    const { repositoryOwner } = await client.graphql<{
      repositoryOwner: (Account & { hasSponsorsListing: boolean }) | null;
    }>(API, ACCOUNT, { login });
    if (repositoryOwner?.hasSponsorsListing) maintainers.push(repositoryOwner);
  }
  return maintainers;
}
