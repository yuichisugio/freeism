/**
 * テスト用の偽のGitHub。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 * @see ./advisories.test.ts
 */
import type { Actor, Commit, Discussion, Issue, PullRequest, Repository } from "./api.ts";
import type { DatabaseSync } from "node:sqlite";

import { createClient } from "../common/client.ts";
import type { Period } from "../common/period.ts";
import type { Advisory } from "./advisories.ts";
import { crawlGithub } from "./crawl.ts";
import type { Connection } from "./progress.ts";
import type { RepositoryScope } from "./source.ts";

// --------------------------------------------------
// データの見本
// --------------------------------------------------

/** 名前ごとに、いつも同じ番号のアカウントを作る。 */
export function user(login: string, __typename = "User"): Actor {
  const databaseId = [...login].reduce(
    (hash, letter) => (hash * 31 + letter.charCodeAt(0)) % 1e9,
    7,
  );
  return { __typename, login, databaseId };
}

export type FakePullRequest = Omit<PullRequest, "id" | "reviews" | "files"> & {
  reviewers: (Actor | null)[];
  /** 変えたファイルのパス。 */
  files: string[];
};
export type FakeDiscussion = Discussion & {
  /**
   * 一覧の並びに使う日時。
   * 本物の一覧は、更新の日時の順に並んでいないことがある。
   */
  sortedAt?: string;
};
export type FakeRepository = Repository & {
  /** 既定のブランチの名前。 */
  defaultBranch: string;
  pushedAt: string;
  oldNames: string[];
  /** 規約違反などで、見られなくなっているか。 */
  blocked: boolean;
  pullRequests: FakePullRequest[];
  issues: Issue[];
  discussions: FakeDiscussion[];
  commits: Commit[];
};

/** 貢献のないリポジトリを作り、changesの項目を置き換える。 */
export const repository = (
  nameWithOwner: string,
  changes: Partial<FakeRepository> = {},
): FakeRepository => ({
  id: `R_${nameWithOwner}`,
  nameWithOwner,
  stargazerCount: 100,
  createdAt: "2021-12-14T00:00:00Z",
  defaultBranch: "main",
  pushedAt: "2026-11-20T00:00:00Z",
  oldNames: [],
  blocked: false,
  pullRequests: [],
  issues: [],
  discussions: [],
  commits: [],
  ...changes,
});

/** マージされたPRを作る。 */
export const pullRequest = (
  number: number,
  mergedAt: string,
  changes: Partial<FakePullRequest> = {},
): FakePullRequest => ({
  number,
  mergedAt,
  updatedAt: mergedAt,
  mergeCommit: { oid: `merge-${number}` },
  author: user("alice"),
  reviewers: [],
  files: ["src/index.md"],
  ...changes,
});

/** 完了として閉じたIssueを作る。 */
export const issue = (number: number, closedAt: string, changes: Partial<Issue> = {}): Issue => ({
  number,
  closedAt,
  updatedAt: closedAt,
  stateReason: "COMPLETED",
  author: user("alice"),
  ...changes,
});

/** bobの回答が選ばれた、aliceの質問を作る。 */
export const discussion = (
  number: number,
  answerChosenAt: string,
  changes: Partial<FakeDiscussion> = {},
): FakeDiscussion => ({
  number,
  answerChosenAt,
  updatedAt: answerChosenAt,
  author: user("alice"),
  answer: { databaseId: number * 1000, author: user("bob") },
  ...changes,
});

/** 同じリポジトリのブランチから出した、コミットに関連するPRを作る。 */
export const associated = (state: string, headRefName = "fix", isCrossRepository = false) => ({
  associatedPullRequests: { nodes: [{ state, headRefName, isCrossRepository }] },
});

/** PRを通らないコミットを作る。 */
export const commit = (
  oid: string,
  committedDate: string,
  changes: Partial<Commit> = {},
): Commit => ({
  oid,
  committedDate,
  parents: { totalCount: 1 },
  author: { user: user("alice") },
  associatedPullRequests: { nodes: [] },
  ...changes,
});

// --------------------------------------------------
// 応答
// --------------------------------------------------

/** 新しい順に並べ、afterの続きからsize件を返す。 */
function newest<T extends { number: number; updatedAt: string; sortedAt?: string }>(
  items: T[],
  size: number,
  after: string | null,
) {
  const key = ({ updatedAt, sortedAt = updatedAt, number }: T) =>
    `${sortedAt} ${String(number).padStart(9, "0")}`;
  const rest = items
    .toSorted((a, b) => key(b).localeCompare(key(a)))
    .filter((item) => after === null || key(item) < after);
  const nodes = rest.slice(0, size);
  const endCursor = nodes.length > 0 ? key(nodes.at(-1)!) : null;
  return { pageInfo: { hasNextPage: rest.length > size, endCursor }, nodes };
}

/** 番号の位置で続きを読む一覧を返す。 */
function numbered<T>(items: T[], size: number, after: string | null) {
  const start = after === null ? 0 : Number(after) + 1;
  const nodes = items.slice(start, start + size);
  const endCursor = nodes.length > 0 ? String(start + nodes.length - 1) : null;
  return { pageInfo: { hasNextPage: items.length > start + size, endCursor }, nodes };
}

/** 一覧ごとの、読むかどうかと、続きの位置。 */
type ConnectionVariables = Record<Connection, boolean> &
  Record<`${Connection}After`, string | null>;
type Variables = ConnectionVariables & {
  id: string;
  owner: string;
  repo: string;
  search: string;
  size: number;
  after: string | null;
  /** レビューの代わりに、変えたファイルを読むか。 */
  files: boolean;
  committedSince: string | null;
  associated: boolean;
};

const reviewsOf = (source: FakePullRequest, size: number, after: string | null) =>
  numbered(
    source.reviewers.map((author) => ({ author, body: "捨てる本文" })),
    size,
    after,
  );

const filesOf = (source: FakePullRequest, after: string | null) =>
  numbered(
    source.files.map((path) => ({ path, additions: 1 })),
    100,
    after,
  );

function repositoryPage(source: FakeRepository, variables: Variables) {
  const { size, committedSince } = variables;
  const commits = source.commits
    .filter(({ committedDate }) => committedSince === null || committedDate >= committedSince)
    .toSorted((a, b) => b.committedDate.localeCompare(a.committedDate))
    .map(({ associatedPullRequests, ...rest }) =>
      variables.associated ? { ...rest, associatedPullRequests } : rest,
    );
  return {
    ...(variables.pullRequests && {
      pullRequests: newest(
        source.pullRequests.map((pullRequest) => {
          const { reviewers: _, files: __, ...rest } = pullRequest;
          return {
            ...rest,
            id: `${source.id} ${rest.number}`,
            ...(variables.files
              ? { files: filesOf(pullRequest, null) }
              : { reviews: reviewsOf(pullRequest, 50, null) }),
            title: "捨てる題名",
          };
        }),
        size,
        variables.pullRequestsAfter,
      ),
    }),
    ...(variables.issues && { issues: newest(source.issues, size, variables.issuesAfter) }),
    ...(variables.discussions && {
      discussions: newest(source.discussions, size, variables.discussionsAfter),
    }),
    ...(variables.commits && {
      defaultBranchRef:
        source.commits.length === 0
          ? null
          : {
              name: source.defaultBranch,
              target: { history: numbered(commits, size, variables.commitsAfter) },
            },
    }),
  };
}

const notFound = (field: string) => ({
  data: { [field]: null },
  errors: [{ type: "NOT_FOUND", message: "Could not resolve" }],
});

const forbidden = { type: "FORBIDDEN", message: "Repository access blocked" };

/** 検索の条件に合うリポジトリを、スター数の多い順に返す。 */
function search(repositories: FakeRepository[], { search: query, size, after }: Variables) {
  const [, stars, since, until] = /stars:>=(\d+) created:(\S+)\.\.(\S+)/.exec(query)!;
  const found = repositories
    .filter(({ stargazerCount }) => stargazerCount >= Number(stars))
    .filter(({ createdAt }) => createdAt >= since! && createdAt <= until!)
    .toSorted((a, b) => b.stargazerCount - a.stargazerCount);
  // 1つの条件で、1,000件までしか返さない。
  const page = numbered(found.slice(0, 1000), size, after);
  const nodes = page.nodes.map(({ issues, discussions, blocked, ...rest }) =>
    blocked
      ? null
      : {
          id: rest.id,
          nameWithOwner: rest.nameWithOwner,
          stargazerCount: rest.stargazerCount,
          createdAt: rest.createdAt,
          pushedAt: rest.pushedAt,
          issues: { nodes: newest(issues, 1, null).nodes },
          discussions: { nodes: newest(discussions, 1, null).nodes },
        },
  );
  return {
    data: { search: { ...page, nodes, repositoryCount: found.length } },
    ...(nodes.includes(null) && { errors: [forbidden] }),
  };
}

export type FakeRequest = { operation: string; query: string; variables: Variables };

/**
 * 偽のfetchと、受けた問い合わせの記録を返す。
 * beforeReplyで、応答の前にデータを変えたり、エラーの応答に替えたりできる。
 */
export function fakeGithub(
  repositories: FakeRepository[],
  beforeReply: (request: FakeRequest, count: number) => Response | void = () => {},
): { fetch: typeof fetch; requests: FakeRequest[] } {
  const requests: FakeRequest[] = [];
  const answer = ({ operation, query, variables }: FakeRequest) => {
    if (operation === "List") return search(repositories, variables);
    if (operation === "Repository") {
      const name = `${variables.owner}/${variables.repo}`.toLowerCase();
      const found = repositories.find(({ nameWithOwner, oldNames }) =>
        [nameWithOwner, ...oldNames].some((candidate) => candidate.toLowerCase() === name),
      );
      return found ? { data: { repository: found } } : notFound("repository");
    }
    if (operation === "Reviews" || operation === "Files") {
      const [id, number] = variables.id.split(" ");
      const source = repositories
        .find((candidate) => candidate.id === id)!
        .pullRequests.find((candidate) => candidate.number === Number(number))!;
      return {
        data: {
          node:
            operation === "Files"
              ? { files: filesOf(source, variables.after) }
              : { reviews: reviewsOf(source, 100, variables.after) },
        },
      };
    }
    const found = repositories.find(({ id }) => id === variables.id);
    if (found?.blocked) return { data: { node: null }, errors: [forbidden] };
    if (found && operation === "MergedCommits") {
      const asked = [...query.matchAll(/(\w+): object\(oid: "(.+?)"\)/g)];
      const commits = new Map(found.commits.map((source) => [source.oid, source]));
      return {
        data: {
          node: {
            defaultBranchRef: { name: found.defaultBranch },
            ...Object.fromEntries(asked.map(([, key, oid]) => [key, commits.get(oid!)])),
          },
        },
      };
    }
    return found ? { data: { node: repositoryPage(found, variables) } } : notFound("node");
  };
  const send = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(init!.body as string);
    const request = { operation: /query (\w+)/.exec(query)![1]!, query, variables };
    requests.push(request);
    return beforeReply(request, requests.length) ?? Response.json(answer(request));
  };
  return { fetch: send as typeof fetch, requests };
}

/** 偽のGitHubから、2026年12月5日に、範囲と期間のデータを読む。 */
export async function crawlFake(
  db: DatabaseSync,
  repositories: FakeRepository[],
  scope: RepositoryScope,
  period: Period = { all: false, from: "2026-11", to: "2026-11" },
): Promise<void> {
  const { fetch } = fakeGithub(repositories);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  await crawlGithub({ db, client, scope, period, now: () => new Date("2026-12-05T00:00:00Z") });
}

// --------------------------------------------------
// 脆弱性の報告
// --------------------------------------------------

/**
 * creditsは、名前と役割の組。
 * 名前がnullなら、削除されたアカウントとする。
 */
export type FakeAdvisory = Omit<Advisory, "credits"> & { credits: [string | null, string][] };

/** Honoの脆弱性の報告を作り、changesの項目を置き換える。 */
export const advisory = (id: string, changes: Partial<FakeAdvisory> = {}): FakeAdvisory => ({
  ghsa_id: id,
  published_at: "2026-11-03T00:00:00Z",
  withdrawn_at: null,
  repository_advisory_url: null,
  source_code_location: "https://github.com/honojs/hono",
  credits: [],
  ...changes,
});

/** 100件ずつ答える偽のfetchと、受けたURLの記録を返す。 */
export function fakeAdvisories(advisories: FakeAdvisory[]): {
  fetch: typeof fetch;
  urls: string[];
} {
  const urls: string[] = [];
  const send = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input as string);
    urls.push(url.href);
    const start = Number(url.searchParams.get("after"));
    const body = advisories.slice(start, start + 100).map((source) => ({
      ...source,
      description: "捨てる説明",
      credits: source.credits.map(([login, type]) => {
        if (login === null) return { user: null, type };
        const { databaseId, __typename } = user(login);
        return { user: { login, id: databaseId, type: __typename }, type };
      }),
    }));
    const links = [`<${url.origin}${url.pathname}?before=0>; rel="prev"`];
    if (advisories.length > start + 100) {
      url.searchParams.set("after", String(start + 100));
      links.push(`<${url.href}>; rel="next"`);
    }
    return Response.json(body, { headers: { link: links.join(", ") } });
  };
  return { fetch: send as typeof fetch, urls };
}
