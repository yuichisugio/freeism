/**
 * テスト用の偽のGitHub。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 * @see ./advisories.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { createClient } from "../common/client.ts";
import type { Period } from "../common/period.ts";
import type { Advisory } from "./advisories.ts";
import type { Actor, Repository } from "./api.ts";
import { crawlGithub } from "./crawl.ts";
import type { Commit, Discussion, Event, Issue, PullRequest, Reaction, Release } from "./page.ts";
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

export type FakeReaction = Omit<Reaction, "id">;
/** コメント、返信、レビュー。 */
export type FakeText = {
  databaseId: number;
  createdAt: string;
  bodyText: string;
  author: Actor | null;
  reactions: FakeReaction[];
  /** Discussionのコメントだけにある。 */
  upvoteCount?: number;
  replies?: FakeText[];
};
/** 一覧を、配列に替えたもの。 */
type Faked<T, Lists> = Omit<T, "id" | "reactions" | keyof Lists> & {
  reactions: FakeReaction[];
} & Lists;

export type FakePullRequest = Faked<
  PullRequest,
  {
    reviews: FakeText[];
    /** 行へのコメントの、やりとりごとの並び。 */
    reviewThreads: FakeText[][];
    comments: FakeText[];
    timelineItems: Event[];
    /** 今付いているラベルの名前。 */
    labels: string[];
    assignedActors: Actor[];
    /** 変えたファイルのパス。 */
    files: string[];
  }
>;
export type FakeIssue = Faked<
  Issue,
  Pick<FakePullRequest, "comments" | "timelineItems" | "labels" | "assignedActors">
>;
export type FakeDiscussion = Faked<
  Discussion,
  {
    comments: FakeText[];
    /** 選ばれた回答の番号。 */
    answer: number | null;
    /**
     * 一覧の並びに使う日時。
     * 本物の一覧は、更新の日時の順に並んでいないことがある。
     */
    sortedAt?: string;
  }
>;
export type FakeCommit = Omit<Commit, "id" | "authors"> & { authors: (Actor | null)[] };
export type FakeRelease = Faked<Omit<Release, "resourcePath">, { tag: string }>;
export type FakeRepository = Repository & {
  /** 既定のブランチの名前。 */
  defaultBranch: string;
  pushedAt: string;
  oldNames: string[];
  /** 規約違反などで、見られなくなっているか。 */
  blocked: boolean;
  pullRequests: FakePullRequest[];
  issues: FakeIssue[];
  discussions: FakeDiscussion[];
  commits: FakeCommit[];
  releases: FakeRelease[];
  /** フォークした人と日時。 */
  forks: [Actor, string][];
  /**
   * スターを付けた人と日時。
   * nullなら、トークンの持ち主が管理していないリポジトリとする。
   */
  stargazers: [Actor, string][] | null;
  watchers: Actor[];
  commitComments: (FakeText & { oid: string; committedDate: string })[];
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
  releases: [],
  forks: [],
  stargazers: null,
  watchers: [],
  commitComments: [],
  ...changes,
});

/** loginが付けたリアクションを作る。 */
export const reaction = (login: string, createdAt: string, content = "HEART"): FakeReaction => ({
  content,
  createdAt,
  user: user(login),
});

/** bobが書いた、コメント、返信、レビューのどれかを作る。 */
export const text = (
  databaseId: number,
  createdAt: string,
  changes: Partial<FakeText> = {},
): FakeText => ({
  databaseId,
  createdAt,
  bodyText: "",
  author: user("bob"),
  reactions: [],
  ...changes,
});

/** loginが起こした、PRかIssueの出来事を作る。 */
export const event = (
  __typename: Event["__typename"],
  login: string,
  createdAt: string,
  changes: Partial<Event> = {},
): Event => ({ __typename, actor: user(login), createdAt, ...changes });

/** aliceが作ってすぐに、マージされたPRを作る。 */
export const pullRequest = (
  number: number,
  mergedAt: string,
  changes: Partial<FakePullRequest> = {},
): FakePullRequest => ({
  number,
  state: "MERGED",
  createdAt: mergedAt,
  updatedAt: mergedAt,
  mergedAt,
  closedAt: mergedAt,
  title: "",
  bodyText: "",
  additions: 0,
  deletions: 0,
  mergeCommit: { oid: `merge-${number}` },
  author: user("alice"),
  reactions: [],
  reviews: [],
  reviewThreads: [],
  comments: [],
  timelineItems: [],
  labels: [],
  assignedActors: [],
  files: ["src/index.md"],
  ...changes,
});

/** aliceが作ってすぐに、完了として閉じられたIssueを作る。 */
export const issue = (
  number: number,
  closedAt: string,
  changes: Partial<FakeIssue> = {},
): FakeIssue => ({
  number,
  createdAt: closedAt,
  updatedAt: closedAt,
  closedAt,
  stateReason: "COMPLETED",
  title: "",
  bodyText: "",
  author: user("alice"),
  reactions: [],
  comments: [],
  timelineItems: [],
  labels: [],
  assignedActors: [],
  ...changes,
});

/** aliceが作った、まだ回答のないDiscussionを作る。 */
export const discussion = (
  number: number,
  createdAt: string,
  changes: Partial<FakeDiscussion> = {},
): FakeDiscussion => ({
  number,
  createdAt,
  updatedAt: createdAt,
  closed: false,
  stateReason: null,
  title: "",
  bodyText: "",
  author: user("alice"),
  upvoteCount: 1,
  reactions: [],
  comments: [],
  answer: null,
  answerChosenAt: null,
  ...changes,
});

/** 同じリポジトリのブランチから出した、コミットに関連するPRを作る。 */
export const associated = (
  state: string,
  headRefName = "fix",
  isCrossRepository = false,
  number = 999,
) => ({
  associatedPullRequests: { nodes: [{ number, state, headRefName, isCrossRepository }] },
});

/** aliceが書いた、PRを通らないコミットを作る。 */
export const commit = (
  oid: string,
  committedDate: string,
  changes: Partial<FakeCommit> = {},
): FakeCommit => ({
  oid,
  committedDate,
  authoredDate: committedDate,
  message: "",
  additions: 0,
  deletions: 0,
  parents: { totalCount: 1 },
  authors: [user("alice")],
  associatedPullRequests: { nodes: [] },
  ...changes,
});

/** aliceが作ってすぐに公開したリリースを作る。 */
export const release = (
  tag: string,
  publishedAt: string,
  changes: Partial<FakeRelease> = {},
): FakeRelease => ({
  tag,
  createdAt: publishedAt,
  publishedAt,
  isDraft: false,
  name: "",
  description: "",
  author: user("alice"),
  reactions: [],
  ...changes,
});

// --------------------------------------------------
// 一覧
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
function numbered<T>(items: T[], size: number, after: string | null = null) {
  const start = after === null ? 0 : Number(after) + 1;
  const nodes = items.slice(start, start + size);
  const endCursor = nodes.length > 0 ? String(start + nodes.length - 1) : null;
  return { pageInfo: { hasNextPage: items.length > start + size, endCursor }, nodes };
}

/** 作られた日時の新しい順に並べる。 */
const newestFirst = <T extends { createdAt: string }>(items: T[]) =>
  items.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

// --------------------------------------------------
// リポジトリの中身
// --------------------------------------------------

/**
 * リポジトリの中身を、応答の形にする。
 * listsは、PRのコメントなどの、件の中の一覧。
 * 持ち主のIDと、項目の名前から引ける。
 */
function render(source: FakeRepository) {
  const lists = new Map<string, unknown[]>();
  /** 続きを読めるように覚えて、数だけを返す。 */
  const count = (id: string, field: string, items: unknown[]) => {
    lists.set(`${id} ${field}`, items);
    return { totalCount: items.length };
  };
  /** 続きを読めるように覚えて、最初のsize件を返す。 */
  const first = (id: string, field: string, size: number, items: unknown[]) => {
    lists.set(`${id} ${field}`, items);
    return numbered(items, size);
  };
  const reactionsOf = (id: string, reactions: FakeReaction[]) => ({
    reactions: count(
      id,
      "reactions",
      reactions.map((found, index) => ({ ...found, id: `${id} ${index}` })),
    ),
  });
  const textIn = (path: string, { databaseId, reactions, replies, ...rest }: FakeText): object => {
    const resourcePath = `/${source.nameWithOwner}/${path}${databaseId}`;
    return {
      ...rest,
      id: resourcePath,
      resourcePath,
      ...reactionsOf(resourcePath, reactions),
      ...(replies && {
        replies: count(
          resourcePath,
          "replies",
          replies.map((reply) => textIn(path, reply)),
        ),
      }),
    };
  };
  const named = (names: string[]) => ({ nodes: names.map((id) => ({ id })) });

  const pullRequests = source.pullRequests.map(({ files, ...found }) => {
    const path = `pull/${found.number}`;
    const id = `${source.id} ${path}`;
    const threads = found.reviewThreads.map((comments, index) => ({
      id: `${id} ${index}`,
      comments: count(
        `${id} ${index}`,
        "comments",
        comments.map((comment) => textIn(`${path}#discussion_r`, comment)),
      ),
    }));
    return {
      ...found,
      id,
      ...reactionsOf(id, found.reactions),
      reviews: first(
        id,
        "reviews",
        30,
        found.reviews.map((review) => textIn(`${path}#pullrequestreview-`, review)),
      ),
      reviewThreads: first(id, "reviewThreads", 30, threads),
      comments: first(
        id,
        "comments",
        30,
        found.comments.map((comment) => textIn(`${path}#issuecomment-`, comment)),
      ),
      timelineItems: first(id, "timelineItems", 50, found.timelineItems),
      labels: named(found.labels),
      assignedActors: named(found.assignedActors.map(({ login }) => login)),
      files: first(
        id,
        "files",
        100,
        files.map((file) => ({ path: file })),
      ),
    };
  });
  const issues = source.issues.map((found) => {
    const path = `issues/${found.number}`;
    const id = `${source.id} ${path}`;
    return {
      ...found,
      id,
      ...reactionsOf(id, found.reactions),
      comments: first(
        id,
        "comments",
        30,
        found.comments.map((comment) => textIn(`${path}#issuecomment-`, comment)),
      ),
      timelineItems: first(id, "timelineItems", 50, found.timelineItems),
      labels: named(found.labels),
      assignedActors: named(found.assignedActors.map(({ login }) => login)),
    };
  });
  const discussions = source.discussions.map(({ answer, ...found }) => {
    const path = `discussions/${found.number}#discussioncomment-`;
    const id = `${source.id} ${path}`;
    return {
      ...found,
      id,
      ...reactionsOf(id, found.reactions),
      comments: first(
        id,
        "comments",
        30,
        found.comments.map((comment) => textIn(path, { upvoteCount: 1, replies: [], ...comment })),
      ),
      answer: answer && { id: `/${source.nameWithOwner}/${path}${answer}`, databaseId: answer },
    };
  });
  const commits = source.commits
    .toSorted((a, b) => b.committedDate.localeCompare(a.committedDate))
    .map(({ authors, ...found }) => ({
      ...found,
      id: `${source.id} ${found.oid}`,
      authors: first(
        `${source.id} ${found.oid}`,
        "authors",
        10,
        authors.map((author) => ({ user: author })),
      ),
    }));
  const releases = newestFirst(source.releases).map(({ tag, ...found }) => {
    const resourcePath = `/${source.nameWithOwner}/releases/tag/${tag.split("/").map(encodeURIComponent).join("/")}`;
    return {
      ...found,
      id: resourcePath,
      resourcePath,
      ...reactionsOf(resourcePath, found.reactions),
    };
  });
  const forks = newestFirst(
    source.forks.map(([owner, createdAt], index) => ({ databaseId: index + 1, owner, createdAt })),
  );
  const stargazers = newestFirst(
    (source.stargazers ?? []).map(([found, createdAt]) => ({ user: found, createdAt })),
  );
  const commitComments = newestFirst(source.commitComments).map(
    ({ oid, committedDate, ...comment }) => ({
      ...textIn(`commit/${oid}#commitcomment-`, comment),
      commit: { committedDate },
    }),
  );
  lists.set(`${source.id} watchers`, source.watchers);
  return {
    lists,
    pullRequests,
    issues,
    discussions,
    commits,
    releases,
    forks,
    stargazers,
    commitComments,
  };
}

// --------------------------------------------------
// 応答
// --------------------------------------------------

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
  /** コメントなどの代わりに、変えたファイルを読むか。 */
  files: boolean;
  /** 読むPRの状態。 */
  states: string[];
  committedSince: string | null;
  associated: boolean;
};

/** コメントなどか、変えたファイルの、読まないほうを除く。 */
function withoutUnread(
  found: ReturnType<typeof render>["pullRequests"][number],
  { files }: Variables,
) {
  const unread = files
    ? ["reviews", "reviewThreads", "comments", "labels", "assignedActors"]
    : ["files"];
  return Object.fromEntries(Object.entries(found).filter(([name]) => !unread.includes(name)));
}

function repositoryPage(source: FakeRepository, variables: Variables) {
  const { size, committedSince } = variables;
  const all = render(source);
  const pullRequests = all.pullRequests.filter(({ state }) => variables.states.includes(state));
  const commits = all.commits
    .filter(({ committedDate }) => committedSince === null || committedDate >= committedSince)
    .map(({ associatedPullRequests, ...rest }) =>
      variables.associated ? { ...rest, associatedPullRequests } : rest,
    );
  const { releases, forks, stargazers, commitComments } = all;
  const lists = {
    pullRequests: () => {
      const { pageInfo, nodes } = newest(pullRequests, size, variables.pullRequestsAfter);
      return { pageInfo, nodes: nodes.map((found) => withoutUnread(found, variables)) };
    },
    issues: () => newest(all.issues, size, variables.issuesAfter),
    discussions: () => newest(all.discussions, size, variables.discussionsAfter),
    releases: () => numbered(releases, size, variables.releasesAfter),
    forks: () => numbered(forks, size, variables.forksAfter),
    stargazers: () => ({
      ...numbered(stargazers, size, variables.stargazersAfter),
      totalCount: stargazers.length,
    }),
    commitComments: () => numbered(commitComments, size, variables.commitCommentsAfter),
    watchers: () => numbered(source.watchers, size, variables.watchersAfter),
  };
  return {
    stargazerCount: source.stargazerCount,
    ...Object.fromEntries(
      Object.entries(lists)
        .filter(([name]) => variables[name as Connection])
        .map(([name, read]) => [name, read()]),
    ),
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

/** 持ち主のIDを並べた問い合わせに、件の中の一覧の続きを返す。 */
function rest(repositories: FakeRepository[], query: string) {
  const lists = repositories.flatMap((source) => [...render(source).lists]);
  const found = new Map(lists);
  const pattern =
    /(\w+): node\(id: "(.+?)"\) \{ \.\.\. on \w+ \{ page: (\w+)\(first: 100([^)]*)\) \{/g;
  const errors: object[] = [];
  const data = Object.fromEntries(
    [...query.matchAll(pattern)].map(([, key, id, field, options]) => {
      const items = found.get(`${id} ${field}`);
      if (!items) {
        errors.push({ type: "NOT_FOUND", message: "Could not resolve" });
        return [key, null];
      }
      const after = /after: "(.+?)"/.exec(options!)?.[1];
      return [key, { page: numbered(items, 100, after) }];
    }),
  );
  return { data, ...(errors.length > 0 && { errors }) };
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
  const last = (items: Parameters<typeof newest>[0]) => ({
    nodes: newest(items, 1, null).nodes.map(({ updatedAt }) => ({ updatedAt })),
  });
  const nodes = page.nodes.map((source) =>
    source.blocked
      ? null
      : {
          id: source.id,
          nameWithOwner: source.nameWithOwner,
          stargazerCount: source.stargazerCount,
          createdAt: source.createdAt,
          pushedAt: source.pushedAt,
          pullRequests: last(source.pullRequests),
          issues: last(source.issues),
          discussions: last(source.discussions),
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
    if (operation === "Rest") return rest(repositories, query);
    if (operation === "Repository") {
      const name = `${variables.owner}/${variables.repo}`.toLowerCase();
      const found = repositories.find(({ nameWithOwner, oldNames }) =>
        [nameWithOwner, ...oldNames].some((candidate) => candidate.toLowerCase() === name),
      );
      return found ? { data: { repository: found } } : notFound("repository");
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
