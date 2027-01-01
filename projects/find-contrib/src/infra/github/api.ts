/**
 * GitHubのGraphQL APIの設定と、リポジトリの名前と一覧の問い合わせ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub」
 * @see https://docs.github.com/en/graphql
 * @see ./crawl.test.ts
 */
import type { Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";

export const API = "https://api.github.com/graphql";
/** 一覧で、1回に読むリポジトリの数。 */
const LIST_PAGE_SIZE = 50;
/** 1つの検索の条件で読める件数の上限。 */
const SEARCH_LIMIT = 1000;
/** 点数の残りがこの数を切ったら、戻る時刻まで待つ。 */
const MIN_REMAINING_POINTS = 10;
/**
 * 見られないものを知らせるerrorsの種類。
 * FORBIDDENは、規約違反などで止められたもの。
 */
export const GONE = ["NOT_FOUND", "FORBIDDEN"];

// --------------------------------------------------
// クライアント
// --------------------------------------------------

/**
 * GITHUB_TOKENを使う、クライアントの設定を返す。
 * トークンがなければ、エラーを投げる。
 */
export function clientOptions(
  token: string | undefined,
  requestsPerSecond: number,
): Parameters<typeof createClient>[0] {
  if (!token) {
    throw new CommandError(
      "GITHUB_TOKENにトークンを入れてください。ghを使っていれば、export GITHUB_TOKEN=$(gh auth token) で入れられます。",
    );
  }
  return {
    requestsPerSecond,
    headers: () => ({ Authorization: `Bearer ${token}` }),
    resumeAt: (headers) => {
      const remaining = Number(headers.get("x-ratelimit-remaining") ?? Infinity);
      if (remaining >= MIN_REMAINING_POINTS) return undefined;
      return (Number(headers.get("x-ratelimit-reset")) + 1) * 1000;
    },
  };
}

// --------------------------------------------------
// 応答の型
// --------------------------------------------------

/** 数値のIDがない種類のアカウントもある。 */
export type Actor = { __typename: string; login: string; databaseId?: number | null };

export type PageInfo = { hasNextPage: boolean; endCursor: string | null };
export type Page<T> = { pageInfo: PageInfo; nodes: T[] };

export type Repository = {
  id: string;
  nameWithOwner: string;
  stargazerCount: number;
  createdAt: string;
};

export type ListedRepository = Repository & {
  /** 最後の動きの日時。 */
  activeAt: string;
};

// --------------------------------------------------
// リポジトリの名前と一覧
// --------------------------------------------------

const REPOSITORY_FIELDS = "id nameWithOwner stargazerCount createdAt";
/** 更新の新しい順。 */
export const NEWEST = "orderBy: { field: UPDATED_AT, direction: DESC }";

/**
 * {owner}/{repo}の名前から、今のリポジトリを返す。
 * 名前が変わっていれば、移った先を返す。
 * なければundefinedを返す。
 */
export async function readRepository(
  client: Client,
  name: string,
): Promise<Repository | undefined> {
  const [owner, repo, ...rest] = name.split("/");
  if (!owner || !repo || rest.length > 0) return undefined;
  const { repository } = await client.graphql<{ repository: Repository | null }>(
    API,
    `query Repository($owner: String!, $repo: String!) {
      repository(owner: $owner, name: $repo) { ${REPOSITORY_FIELDS} }
    }`,
    { owner, repo },
    { ignore: GONE },
  );
  return repository ?? undefined;
}

const LIST_QUERY = `
  query List($search: String!, $size: Int!, $after: String) {
    search(type: REPOSITORY, query: $search, first: $size, after: $after) {
      repositoryCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on Repository {
          ${REPOSITORY_FIELDS}
          pushedAt
          pullRequests(first: 1, ${NEWEST}) { nodes { updatedAt } }
          issues(first: 1, ${NEWEST}) { nodes { updatedAt } }
          discussions(first: 1, ${NEWEST}) { nodes { updatedAt } }
        }
      }
    }
  }
`;

type ListResponse = {
  /** 見られないリポジトリは、null。 */
  search: Page<
    | (Repository & {
        pushedAt: string | null;
      } & Record<"pullRequests" | "issues" | "discussions", { nodes: { updatedAt: string }[] }>)
    | null
  > & { repositoryCount: number };
};

/**
 * 作られた日時がsince以上until未満の、スター数がminStars以上のリポジトリをすべて返す。
 * 検索の上限を超えたら、期間を半分に分けて読む。
 */
export async function readList(
  client: Client,
  minStars: number,
  { since, until }: { since: number; until: number },
): Promise<ListedRepository[]> {
  const time = (value: number) => new Date(value).toISOString().slice(0, 19);
  const created = `${time(since)}Z..${time(until - 1000)}Z`;
  const search = `is:public stars:>=${minStars} created:${created}`;

  const found = new Map<string, ListedRepository>();
  let blocked = 0;
  let after: string | null = null;
  do {
    const { search: page }: ListResponse = await client.graphql<ListResponse>(
      API,
      LIST_QUERY,
      { search, size: LIST_PAGE_SIZE, after },
      { ignore: GONE },
    );
    if (page.repositoryCount > SEARCH_LIMIT) {
      const middle = Math.floor((since + until) / 2 / 1000) * 1000;
      return [
        ...(await readList(client, minStars, { since, until: middle })),
        ...(await readList(client, minStars, { since: middle, until })),
      ];
    }
    for (const node of page.nodes) {
      if (!node) {
        blocked++;
        continue;
      }
      const { pushedAt, pullRequests, issues, discussions, ...repository } = node;
      const times = [pullRequests, issues, discussions].flatMap(({ nodes }) =>
        nodes.map(({ updatedAt }) => updatedAt),
      );
      const activeAt = [pushedAt ?? "", ...times].reduce((a, b) => (a > b ? a : b));
      found.set(repository.id, { ...repository, activeAt });
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after !== null);
  if (blocked > 0) {
    console.error(`見られないリポジトリを、一覧に入れませんでした: ${blocked}件`);
  }
  return [...found.values()];
}
