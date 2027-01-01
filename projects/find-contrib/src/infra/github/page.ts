/**
 * リポジトリの中身の1ページ分を読む、問い合わせと応答の型。
 * 1ページには、PRやIssueなどの一覧と、それぞれの中のコメントなどの最初の分が入る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「読み方」
 * @see https://docs.github.com/en/graphql
 * @see ./crawl.test.ts
 */
import { posix } from "node:path";

import type { Client } from "../common/client.ts";
import { type Actor, API, GONE, NEWEST, type Page, type PageInfo } from "./api.ts";
import { type Connection, CONNECTIONS, type Progress } from "./progress.ts";

// --------------------------------------------------
// 応答の型
// --------------------------------------------------

/**
 * PRのコメントなどの、件の中の一覧。
 * 数だけを読んだものには、totalCountだけがある。
 */
export type List<T> = { totalCount?: number; pageInfo?: PageInfo; nodes?: T[] };

export type Reaction = { id: string; content: string; createdAt: string; user: Actor | null };
export type Reactable = {
  id: string;
  reactions: List<Reaction>;
  /** Discussionと、その最上位のコメントにだけ、項目がある。 */
  upvoteCount?: number;
};

/** コメント、返信、レビュー。 */
export type Text = Reactable & {
  /** /{owner}/{repo}/から始まる、URLのパス。 */
  resourcePath: string;
  createdAt: string;
  bodyText: string;
  author: Actor | null;
};
export type DiscussionComment = Text & { replies?: List<Text> };
/** 行へのコメントの、やりとり1つ。 */
type Thread = { id: string; comments: List<Text> };

/** PRかIssueに起きた出来事。 */
export type Event = {
  __typename:
    | "ClosedEvent"
    | "LabeledEvent"
    | "AssignedEvent"
    | "ReviewRequestedEvent"
    | "ReviewRequestRemovedEvent";
  createdAt: string;
  actor: Actor | null;
  /** 閉じるきっかけになったもので、PRとコミットだけに、種類がある。 */
  closer?: { __typename?: string } | null;
  label?: { id: string };
  assignee?: { id: string } | null;
  /** 見られないチームでは、null。 */
  requestedReviewer?: { id: string } | null;
};

/** PR、Issue、Discussionに共通の項目。 */
type Item = Reactable & {
  number: number;
  createdAt: string;
  updatedAt: string;
  title: string;
  bodyText: string;
  author: Actor | null;
};

/** PRとIssueに共通の項目。 */
export type Workable = Item & {
  closedAt: string | null;
  timelineItems: List<Event>;
  /** 以下は、翻訳のパスを読むときは、項目がない。 */
  labels?: { nodes: { id: string }[] };
  assignedActors?: { nodes: { id: string }[] };
  comments?: List<Text>;
};

export type PullRequest = Workable & {
  state: string;
  mergedAt: string | null;
  mergeCommit: { oid: string } | null;
  additions: number;
  deletions: number;
  /** 翻訳のパスを読むときは、項目がない。 */
  reviews?: List<Text>;
  reviewThreads?: List<Thread>;
  /** 翻訳のパスを読むときだけ、項目がある。 */
  files?: List<{ path: string }> | null;
};

export type Issue = Workable & {
  /** 開き直されたものはREOPENED、一度も閉じていないものはnull。 */
  stateReason: string | null;
};

export type Discussion = Item & {
  closed: boolean;
  stateReason: string | null;
  comments: List<DiscussionComment>;
  answer: { id: string; databaseId: number } | null;
  /** ほかのリポジトリから移されたものなど、回答があっても、日時が分からなければnull。 */
  answerChosenAt: string | null;
};

export type Commit = {
  id: string;
  oid: string;
  committedDate: string;
  authoredDate: string;
  message: string;
  additions: number;
  deletions: number;
  parents: { totalCount: number };
  authors: List<{ user: Actor | null }>;
  /** 読まなければ、項目がない。 */
  associatedPullRequests?: {
    nodes: { number: number; state: string; headRefName: string; isCrossRepository: boolean }[];
  };
};

export type Release = Reactable & {
  resourcePath: string;
  createdAt: string;
  isDraft: boolean;
  /** 下書きでは、null。 */
  publishedAt: string | null;
  name: string | null;
  description: string | null;
  author: Actor | null;
};
export type Fork = { databaseId: number; createdAt: string; owner: Actor };
export type Star = { createdAt: string; user: Actor };
/** コミットがなくなっていれば、commitはnull。 */
export type CommitComment = Text & { commit: { committedDate: string } | null };

/**
 * リポジトリの1ページ分。
 * 読まなかった一覧は、項目がない。
 */
export type RepositoryPage = {
  stargazerCount: number;
  pullRequests?: Page<PullRequest>;
  issues?: Page<Issue>;
  discussions?: Page<Discussion>;
  commits?: Page<Commit>;
  /** 既定のブランチの名前。 */
  defaultBranch?: string;
  releases?: Page<Release>;
  forks?: Page<Fork>;
  stargazers?: Page<Star> & { totalCount: number };
  commitComments?: Page<CommitComment>;
  watchers?: Page<Actor>;
};

// --------------------------------------------------
// 件の中の一覧
// --------------------------------------------------

const USER = "__typename login databaseId";
const ACTOR = `
  __typename
  login
  ... on User { databaseId }
  ... on Bot { databaseId }
  ... on Organization { databaseId }
  ... on Mannequin { databaseId }
`;
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const REACTIONS = "reactions { totalCount }";
/** コメントなどの項目を、日時の項目の名前を指定して作る。 */
const textFields = (time: string) =>
  `id resourcePath createdAt: ${time} bodyText author { ${ACTOR} } ${REACTIONS}`;
const TEXT = textFields("createdAt");
const DISCUSSION_COMMENT = `${TEXT} upvoteCount replies { totalCount }`;

const ISSUE_EVENTS = `
  __typename
  ... on ClosedEvent {
    createdAt actor { ${ACTOR} }
    closer { ... on PullRequest { __typename } ... on Commit { __typename } }
  }
  ... on LabeledEvent { createdAt actor { ${ACTOR} } label { id } }
  ... on AssignedEvent { createdAt actor { ${ACTOR} } assignee { ... on Node { id } } }
`;
const PULL_REQUEST_EVENTS = `
  ${ISSUE_EVENTS}
  ... on ReviewRequestedEvent {
    createdAt actor { ${ACTOR} } requestedReviewer { ... on Node { id } }
  }
  ... on ReviewRequestRemovedEvent { createdAt requestedReviewer { ... on Node { id } } }
`;

/** 件の中の一覧の、持ち主の型、項目の名前、絞り込み、読む項目。 */
const LISTS = {
  reactions: ["Reactable", "reactions", "", `id content createdAt user { ${USER} }`],
  // 書いた本人にだけ見える、送る前のレビューを除く。
  reviews: [
    "PullRequest",
    "reviews",
    ", states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]",
    textFields("submittedAt"),
  ],
  // 2016年より前の行へのコメントは、どのレビューにも付いていないため、やりとりから読む。
  threads: ["PullRequest", "reviewThreads", "", "id comments { totalCount }"],
  threadComments: ["PullRequestReviewThread", "comments", "", TEXT],
  pullRequestComments: ["PullRequest", "comments", "", TEXT],
  pullRequestEvents: [
    "PullRequest",
    "timelineItems",
    `, itemTypes: [
      CLOSED_EVENT, LABELED_EVENT, ASSIGNED_EVENT, REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT
    ]`,
    PULL_REQUEST_EVENTS,
  ],
  files: ["PullRequest", "files", "", "path"],
  issueComments: ["Issue", "comments", "", TEXT],
  issueEvents: [
    "Issue",
    "timelineItems",
    ", itemTypes: [CLOSED_EVENT, LABELED_EVENT, ASSIGNED_EVENT]",
    ISSUE_EVENTS,
  ],
  discussionComments: ["Discussion", "comments", "", DISCUSSION_COMMENT],
  replies: ["DiscussionComment", "replies", "", TEXT],
  authors: ["Commit", "authors", "", `user { ${USER} }`],
  watchers: ["Repository", "watchers", "", USER],
} as const;
type ListName = keyof typeof LISTS;

/** 件の中の一覧の、最初のsize件を読む項目を作る。 */
function firstOf(name: ListName, size: number, directive = ""): string {
  const [, field, filter, nodes] = LISTS[name];
  return `${field}(first: ${size}${filter}) ${directive} { ${PAGE_INFO} nodes { ${nodes} } }`;
}

// --------------------------------------------------
// 1ページ分
// --------------------------------------------------

/** リポジトリの一覧の、続きのsize件を読む項目を作る。 */
const connection = (name: Connection, order: string, nodes: string, count = "") => `
  ${name}(first: $size, after: $${name}After${order}) @include(if: $${name}) {
    ${count} ${PAGE_INFO} ${nodes}
  }
`;
const CREATED = ", orderBy: { field: CREATED_AT, direction: DESC }";

const ITEM = `
  id number createdAt updatedAt title bodyText author { ${ACTOR} } ${REACTIONS}
`;
const CURRENT =
  "labels(first: 100) { nodes { id } } assignedActors(first: 10) { nodes { ... on Node { id } } }";
const ASSOCIATED = "nodes { number state headRefName isCrossRepository }";

const PAGE_QUERY = `
  query RepositoryPage(
    $id: ID!, $size: Int!, $files: Boolean!, $states: [PullRequestState!]
    $committedSince: GitTimestamp, $associated: Boolean!
    ${CONNECTIONS.map((name) => `$${name}: Boolean!, $${name}After: String`).join("\n")}
  ) {
    node(id: $id) {
      ... on Repository {
        stargazerCount
        ${connection(
          "pullRequests",
          `, states: $states, ${NEWEST}`,
          `nodes {
            ${ITEM} state mergedAt closedAt additions deletions mergeCommit { oid }
            ${firstOf("pullRequestEvents", 50)}
            ... @skip(if: $files) {
              ${CURRENT} ${firstOf("reviews", 30)} ${firstOf("threads", 30)}
              ${firstOf("pullRequestComments", 30)}
            }
            ${firstOf("files", 100, "@include(if: $files)")}
          }`,
        )}
        ${connection(
          "issues",
          `, ${NEWEST}`,
          `nodes {
            ${ITEM} stateReason closedAt ${CURRENT}
            ${firstOf("issueEvents", 50)} ${firstOf("issueComments", 30)}
          }`,
        )}
        ${connection(
          "discussions",
          `, ${NEWEST}`,
          `nodes {
            ${ITEM} upvoteCount closed stateReason answerChosenAt answer { id databaseId }
            ${firstOf("discussionComments", 30)}
          }`,
        )}
        ${connection(
          "releases",
          CREATED,
          `nodes {
            id resourcePath createdAt isDraft publishedAt name description
            author { ${USER} } ${REACTIONS}
          }`,
        )}
        ${connection(
          "forks",
          CREATED,
          `nodes {
            databaseId createdAt
            owner {
              __typename login ... on User { databaseId } ... on Organization { databaseId }
            }
          }`,
        )}
        ${connection(
          "stargazers",
          ", orderBy: { field: STARRED_AT, direction: DESC }",
          `nodes: edges { createdAt: starredAt user: node { ${USER} } }`,
          "totalCount",
        )}
        ${connection("watchers", "", `nodes { ${USER} }`)}
        # 順番を選べず、古い順に並んでいるため、後ろから読む。
        commitComments(last: $size, before: $commitCommentsAfter) @include(if: $commitComments) {
          pageInfo { hasNextPage: hasPreviousPage endCursor: startCursor }
          nodes { ${TEXT} commit { committedDate } }
        }
        defaultBranchRef @include(if: $commits) {
          name
          target {
            ... on Commit {
              history(first: $size, after: $commitsAfter, since: $committedSince) {
                ${PAGE_INFO}
                nodes {
                  id oid committedDate authoredDate message additions deletions
                  parents { totalCount }
                  ${firstOf("authors", 10)}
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

/**
 * connectionsの一覧を、progressの続きの位置からsize件ずつ読む。
 * pathがあれば、マージされたPRだけを、コメントなどの代わりに、変えたファイルと一緒に読む。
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
    states: path === "" ? ["OPEN", "CLOSED", "MERGED"] : ["MERGED"],
    committedSince: progress.committedSince || null,
    associated,
  };
  for (const name of CONNECTIONS) {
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
  return {
    ...page,
    commits: defaultBranchRef?.target.history,
    defaultBranch: defaultBranchRef?.name,
  };
}

// --------------------------------------------------
// 件の中の続き
// --------------------------------------------------

/** 1回に読む、件の中の一覧の件数。 */
const REST_SIZE = 100;

type Rest = { name: ListName; id: string; list: List<unknown> };

/**
 * pathのファイルを変えたPRかを返す。
 * pathには、フォルダもファイルも書ける。
 */
export const changesPath = ({ files }: Pick<PullRequest, "files">, path: string): boolean =>
  files?.nodes?.some((file) => !posix.relative(path, file.path).startsWith("..")) ?? false;

/** コメントなどの一覧と、そのリアクションと返信の一覧を返す。 */
function* textLists(
  name: ListName,
  id: string,
  list: List<DiscussionComment> | undefined,
): Generator<Rest> {
  if (!list) return;
  yield { name, id, list };
  for (const text of list.nodes ?? []) {
    yield { name: "reactions", id: text.id, list: text.reactions };
    yield* textLists("replies", text.id, text.replies);
  }
}

/** ページの中の、件の中の一覧をすべて返す。 */
function* listsIn(id: string, page: RepositoryPage, path: string): Generator<Rest> {
  const reactionsOf = (item: Reactable): Rest => ({
    name: "reactions",
    id: item.id,
    list: item.reactions,
  });

  for (const pullRequest of page.pullRequests?.nodes ?? []) {
    const { files, reviewThreads } = pullRequest;
    if (path !== "" && !changesPath(pullRequest, path)) {
      if (files) yield { name: "files", id: pullRequest.id, list: files };
      continue;
    }
    yield reactionsOf(pullRequest);
    yield { name: "pullRequestEvents", id: pullRequest.id, list: pullRequest.timelineItems };
    yield* textLists("reviews", pullRequest.id, pullRequest.reviews);
    yield* textLists("pullRequestComments", pullRequest.id, pullRequest.comments);
    if (reviewThreads) yield { name: "threads", id: pullRequest.id, list: reviewThreads };
    for (const thread of reviewThreads?.nodes ?? []) {
      yield* textLists("threadComments", thread.id, thread.comments);
    }
  }
  for (const issue of page.issues?.nodes ?? []) {
    yield reactionsOf(issue);
    yield { name: "issueEvents", id: issue.id, list: issue.timelineItems };
    yield* textLists("issueComments", issue.id, issue.comments);
  }
  for (const discussion of page.discussions?.nodes ?? []) {
    yield reactionsOf(discussion);
    yield* textLists("discussionComments", discussion.id, discussion.comments);
  }
  for (const commit of page.commits?.nodes ?? []) {
    yield { name: "authors", id: commit.id, list: commit.authors };
  }
  for (const item of [...(page.releases?.nodes ?? []), ...(page.commitComments?.nodes ?? [])]) {
    yield reactionsOf(item);
  }
  if (page.watchers) yield { name: "watchers", id, list: page.watchers };
}

/** 数だけを読んだものは、1件でもあれば、続きがあるとみなす。 */
const hasRest = ({ list: { totalCount, pageInfo } }: Rest) =>
  pageInfo ? pageInfo.hasNextPage : totalCount! > 0;

/**
 * ページの中の、件の中の一覧の続きを、count個の一覧までまとめて読み、ページに足す。
 * 続きがなければ、falseを返す。
 * 重すぎれば、TooHeavyErrorを投げる。
 */
export async function readRest(
  client: Client,
  { id, path }: { id: string; path: string },
  page: RepositoryPage,
  count: number,
): Promise<boolean> {
  const rests = [...listsIn(id, page, path)].filter(hasRest).slice(0, count);
  if (rests.length === 0) return false;

  const fields = rests.map(({ name, id: owner, list }, index) => {
    const [type, field, filter, nodes] = LISTS[name];
    const after = list.pageInfo ? `, after: "${list.pageInfo.endCursor}"` : "";
    return `
      rest${index}: node(id: "${owner}") { ... on ${type} { page: ${field}(first: ${REST_SIZE}${filter}${after}) {
        ${PAGE_INFO} nodes { ${nodes} }
      } } }`;
  });
  const found = await client.graphql<Record<string, { page: Page<unknown> } | null>>(
    API,
    `query Rest { ${fields.join("")} }`,
    {},
    { ignore: GONE, splittable: rests.length > 1 },
  );
  for (const [index, { list }] of rests.entries()) {
    const next = found[`rest${index}`]?.page;
    list.nodes = [...(list.nodes ?? []), ...(next?.nodes ?? [])];
    // 読んでいる間に消えたものは、続きがないものとする。
    list.pageInfo = next?.pageInfo ?? { hasNextPage: false, endCursor: null };
  }
  return true;
}

// --------------------------------------------------
// コミットの通ったPR
// --------------------------------------------------

/**
 * コミットが、既定のブランチに入るときに通った、マージ済みのPRの番号を返す。
 * 通っていなければ、0を返す。
 * 既定のブランチから別のブランチへ出したPRには、直接のコミットも入るため、数えない。
 * 関連するPRを読んでいなければ、undefinedを返す。
 */
export function mergedNumber(
  { associatedPullRequests }: Pick<Commit, "associatedPullRequests">,
  defaultBranch: string | undefined,
): number | undefined {
  if (!associatedPullRequests) return undefined;
  const merged = associatedPullRequests.nodes.find(
    ({ state, headRefName, isCrossRepository }) =>
      state === "MERGED" && (isCrossRepository || headRefName !== defaultBranch),
  );
  return merged?.number ?? 0;
}

/**
 * リポジトリのコミットごとに、通ったマージ済みのPRの番号を返す。
 * リポジトリがなくなっていれば、undefinedを返す。
 * 重すぎれば、TooHeavyErrorを投げる。
 */
export async function findMergedNumbers(
  client: Client,
  id: string,
  oids: string[],
): Promise<Map<string, number> | undefined> {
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
  return new Map(
    oids.map((oid, index) => [oid, mergedNumber(node[`commit${index}`] ?? {}, defaultBranch) ?? 0]),
  );
}
