/**
 * GitHubのGraphQL APIの問い合わせと、応答の型。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub」
 * @see https://docs.github.com/en/graphql
 * @see ./crawl.test.ts
 */
import { posix } from "node:path";

import type { Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import type { Connection, Progress } from "./progress.ts";

const API = "https://api.github.com/graphql";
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
const GONE = ["NOT_FOUND", "FORBIDDEN"];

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

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: T[] };

type Reviews = Page<{ author: Actor | null }>;
type Files = Page<{ path: string }>;

export type PullRequest = {
  id: string;
  number: number;
  updatedAt: string;
  mergedAt: string;
  mergeCommit: { oid: string } | null;
  author: Actor | null;
  /** リポジトリの全体を読むときだけ、項目がある。 */
  reviews?: Reviews;
  /** 翻訳のパスを読むときだけ、項目がある。 */
  files?: Files | null;
};

export type Issue = {
  number: number;
  updatedAt: string;
  closedAt: string;
  stateReason: string | null;
  author: Actor | null;
};

export type Discussion = {
  number: number;
  updatedAt: string;
  /** ほかのリポジトリから移されたものなど、日時が分からなければnull。 */
  answerChosenAt: string | null;
  author: Actor | null;
  answer: { databaseId: number; author: Actor | null };
};

export type Commit = {
  oid: string;
  committedDate: string;
  parents: { totalCount: number };
  author: { user: Actor | null };
  /** 読まなければ、項目がない。 */
  associatedPullRequests?: {
    nodes: { state: string; headRefName: string; isCrossRepository: boolean }[];
  };
};

/**
 * マージされたPRを通って、既定のブランチに入ったコミットかを返す。
 * 既定のブランチから別のブランチへ出したPRには、直接のコミットも入るため、数えない。
 * 関連するPRを読んでいなければ、undefinedを返す。
 */
export const isMerged = (
  { associatedPullRequests }: Pick<Commit, "associatedPullRequests">,
  defaultBranch: string | undefined,
) =>
  associatedPullRequests?.nodes.some(
    ({ state, headRefName, isCrossRepository }) =>
      state === "MERGED" && (isCrossRepository || headRefName !== defaultBranch),
  );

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

/**
 * リポジトリの1ページ分。
 * 読まなかった一覧は、項目がない。
 */
export type RepositoryPage = {
  pullRequests?: Page<PullRequest>;
  issues?: Page<Issue>;
  discussions?: Page<Discussion>;
  commits?: Page<Commit>;
  /** 既定のブランチの名前。 */
  defaultBranch?: string;
};

// --------------------------------------------------
// リポジトリの名前と一覧
// --------------------------------------------------

const REPOSITORY_FIELDS = "id nameWithOwner stargazerCount createdAt";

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
          issues(first: 1, states: CLOSED, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { updatedAt }
          }
          discussions(first: 1, answered: true, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { updatedAt }
          }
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
        issues: { nodes: { updatedAt: string }[] };
        discussions: { nodes: { updatedAt: string }[] };
      })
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
      const { pushedAt, issues, discussions, ...repository } = node;
      const times = [...issues.nodes, ...discussions.nodes].map(({ updatedAt }) => updatedAt);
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

// --------------------------------------------------
// リポジトリの中身
// --------------------------------------------------

const ACTOR = `
  __typename
  login
  ... on User { databaseId }
  ... on Bot { databaseId }
  ... on Organization { databaseId }
  ... on Mannequin { databaseId }
`;
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const ASSOCIATED = "nodes { state headRefName isCrossRepository }";
const NEWEST = "orderBy: { field: UPDATED_AT, direction: DESC }";
/** 書いた本人にだけ見える、送る前のレビューを除く。 */
const REVIEW_STATES = "states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]";

const PAGE_QUERY = `
  query RepositoryPage(
    $id: ID!, $size: Int!, $files: Boolean!, $committedSince: GitTimestamp
    $pullRequests: Boolean!, $pullRequestsAfter: String
    $issues: Boolean!, $issuesAfter: String
    $discussions: Boolean!, $discussionsAfter: String
    $commits: Boolean!, $commitsAfter: String, $associated: Boolean!
  ) {
    node(id: $id) {
      ... on Repository {
        pullRequests(states: MERGED, first: $size, after: $pullRequestsAfter, ${NEWEST})
          @include(if: $pullRequests) {
          ${PAGE_INFO}
          nodes {
            id number updatedAt mergedAt mergeCommit { oid }
            author { ${ACTOR} }
            reviews(first: 50, ${REVIEW_STATES}) @skip(if: $files) {
              ${PAGE_INFO} nodes { author { ${ACTOR} } }
            }
            files(first: 100) @include(if: $files) { ${PAGE_INFO} nodes { path } }
          }
        }
        issues(states: CLOSED, first: $size, after: $issuesAfter, ${NEWEST})
          @include(if: $issues) {
          ${PAGE_INFO}
          nodes { number updatedAt closedAt stateReason author { ${ACTOR} } }
        }
        discussions(answered: true, first: $size, after: $discussionsAfter, ${NEWEST})
          @include(if: $discussions) {
          ${PAGE_INFO}
          nodes {
            number updatedAt answerChosenAt
            author { ${ACTOR} }
            answer { databaseId author { ${ACTOR} } }
          }
        }
        defaultBranchRef @include(if: $commits) {
          name
          target {
            ... on Commit {
              history(first: $size, after: $commitsAfter, since: $committedSince) {
                ${PAGE_INFO}
                nodes {
                  oid committedDate
                  parents { totalCount }
                  author { user { __typename login databaseId } }
                  associatedPullRequests(first: 5) @include(if: $associated) { ${ASSOCIATED} }
                }
              }
            }
          }
        }
      }
    }
  }
`;

const REVIEWS_QUERY = `
  query Reviews($id: ID!, $after: String) {
    node(id: $id) {
      ... on PullRequest {
        reviews(first: 100, after: $after, ${REVIEW_STATES}) {
          ${PAGE_INFO} nodes { author { ${ACTOR} } }
        }
      }
    }
  }
`;

const FILES_QUERY = `
  query Files($id: ID!, $after: String) {
    node(id: $id) {
      ... on PullRequest { files(first: 100, after: $after) { ${PAGE_INFO} nodes { path } } }
    }
  }
`;

/** 1回で読めなかった、残りのレビューを足す。 */
async function readRestReviews(client: Client, { id, reviews }: PullRequest): Promise<void> {
  while (reviews?.pageInfo.hasNextPage) {
    const { node } = await client.graphql<{ node: { reviews: Reviews } }>(API, REVIEWS_QUERY, {
      id,
      after: reviews.pageInfo.endCursor,
    });
    reviews.nodes.push(...node.reviews.nodes);
    reviews.pageInfo = node.reviews.pageInfo;
  }
}

/**
 * pathのファイルを変えたPRかを返す。
 * pathには、フォルダもファイルも書ける。
 */
export const changesPath = ({ files }: Pick<PullRequest, "files">, path: string): boolean =>
  files?.nodes.some((file) => !posix.relative(path, file.path).startsWith("..")) ?? false;

/** 1回で読めなかった、残りのファイルを、pathのファイルが見つかるまで足す。 */
async function readRestFiles(
  client: Client,
  pullRequest: PullRequest,
  path: string,
): Promise<void> {
  const { id, files } = pullRequest;
  while (files?.pageInfo.hasNextPage && !changesPath(pullRequest, path)) {
    const { node } = await client.graphql<{ node: { files: Files } }>(API, FILES_QUERY, {
      id,
      after: files.pageInfo.endCursor,
    });
    files.nodes.push(...node.files.nodes);
    files.pageInfo = node.files.pageInfo;
  }
}

/**
 * connectionsの一覧を、progressの続きの位置からsize件ずつ読む。
 * pathがあれば、PRのレビューの代わりに、変えたファイルを読む。
 * associatedなら、コミットに関連するPRも読む。
 * リポジトリがなくなっていれば、undefinedを返す。
 * 重すぎれば、TooHeavyErrorを投げる。
 */
export async function readRepositoryPage(
  client: Client,
  { id, path }: { id: string; path: string },
  {
    connections,
    progress,
    size,
    associated,
  }: { connections: Connection[]; progress: Progress; size: number; associated: boolean },
): Promise<RepositoryPage | undefined> {
  const variables: Record<string, unknown> = {
    id,
    size,
    files: path !== "",
    committedSince: progress.committedSince || null,
    associated,
  };
  for (const name of ["pullRequests", "issues", "discussions", "commits"] as const) {
    variables[name] = connections.includes(name);
    variables[`${name}After`] = progress.cursors[name] ?? null;
  }
  const { node } = await client.graphql<{
    node:
      | (Omit<RepositoryPage, "commits" | "defaultBranch"> & {
          /** 空のリポジトリでは、null。 */
          defaultBranchRef?: { name: string; target: { history: Page<Commit> } } | null;
        })
      | null;
  }>(API, PAGE_QUERY, variables, { ignore: GONE, splittable: size > 1 });
  if (!node) return undefined;

  const { defaultBranchRef, ...page } = node;
  for (const pullRequest of page.pullRequests?.nodes ?? []) {
    // 読む範囲より前に更新されたものは、保存しない。
    if (pullRequest.updatedAt < progress.updatedSince) break;
    await readRestReviews(client, pullRequest);
    await readRestFiles(client, pullRequest, path);
  }
  return {
    ...page,
    commits: defaultBranchRef?.target.history,
    defaultBranch: defaultBranchRef?.name,
  };
}

/**
 * リポジトリのコミットのうち、マージされたPRを通ったものを返す。
 * リポジトリがなくなっていれば、undefinedを返す。
 * 重すぎれば、TooHeavyErrorを投げる。
 */
export async function findMergedCommits(
  client: Client,
  id: string,
  oids: string[],
): Promise<Set<string> | undefined> {
  const fields = oids.map(
    (oid, index) => `
      commit${index}: object(oid: "${oid}") {
        ... on Commit { associatedPullRequests(first: 5) { ${ASSOCIATED} } }
      }`,
  );
  const { node } = await client.graphql<{
    node:
      | (Record<string, Pick<Commit, "associatedPullRequests"> | null> & {
          defaultBranchRef: { name: string } | null;
        })
      | null;
  }>(
    API,
    `query MergedCommits($id: ID!) { node(id: $id) { ... on Repository {
      defaultBranchRef { name }${fields.join("")}
    } } }`,
    { id },
    { ignore: GONE, splittable: oids.length > 1 },
  );
  if (!node) return undefined;
  const defaultBranch = node.defaultBranchRef?.name;
  return new Set(oids.filter((_, index) => isMerged(node[`commit${index}`] ?? {}, defaultBranch)));
}
