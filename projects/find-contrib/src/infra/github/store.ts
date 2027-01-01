/**
 * 応答から残す項目を選んで保存する。
 * どの関数も、トランザクションの中で呼ぶ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「保存する内容」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import type { Actor, ListedRepository, Repository } from "./api.ts";
import {
  changesPath,
  type Commit,
  type Discussion,
  type Event,
  type Issue,
  mergedNumber,
  type PullRequest,
  type Reactable,
  type Release,
  type RepositoryPage,
  type Text,
  type Workable,
} from "./page.ts";
import type { Progress, Range } from "./progress.ts";

// --------------------------------------------------
// リポジトリ
// --------------------------------------------------

/** リポジトリの今の名前とスター数を保存する。 */
export function saveRepository(db: DatabaseSync, repository: Repository): void {
  db.prepare(
    `INSERT INTO repositories (id, name, stars, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, stars = excluded.stars`,
  ).run(repository.id, repository.nameWithOwner, repository.stargazerCount, repository.createdAt);
}

/**
 * monthに作られた、スター数がminStars以上のリポジトリの一覧を保存する。
 * 一覧から外れたリポジトリには、外れた印を付ける。
 */
export function saveList(
  db: DatabaseSync,
  { minStars, month }: { minStars: number; month: string },
  repositories: ListedRepository[],
  listedAt: string,
): void {
  db.prepare(
    `UPDATE repositories SET listed_at = NULL WHERE substr(created_at, 1, 7) = ? AND stars >= ?`,
  ).run(month, minStars);
  const list = db.prepare("UPDATE repositories SET active_at = ?, listed_at = ? WHERE id = ?");
  for (const repository of repositories) {
    saveRepository(db, repository);
    list.run(repository.activeAt, listedAt, repository.id);
  }
}

/** なくなったリポジトリを、一覧から外す。 */
export function unlist(db: DatabaseSync, id: string): void {
  db.prepare("UPDATE repositories SET listed_at = NULL WHERE id = ?").run(id);
}

// --------------------------------------------------
// 読んだ範囲
// --------------------------------------------------

export type Read = { range: Range | undefined; progress: Progress | undefined };

/** 読んだ範囲の行を、型に直す。 */
export function toRead(row: Record<string, unknown> | undefined): Read {
  const { from_month: from, read_at: readAt, progress } = row ?? {};
  return {
    range: readAt ? { from: from as string, readAt: readAt as string } : undefined,
    progress: progress ? (JSON.parse(progress as string) as Progress) : undefined,
  };
}

export const loadRead = (db: DatabaseSync, id: string, path: string): Read =>
  toRead(db.prepare("SELECT * FROM reads WHERE repository_id = ? AND path = ?").get(id, path));

export function saveRead(
  db: DatabaseSync,
  { id, path }: { id: string; path: string },
  { range, progress }: Read,
): void {
  upsert(db, "reads", {
    repository_id: id,
    path,
    from_month: range?.from ?? null,
    read_at: range?.readAt ?? null,
    progress: progress ? JSON.stringify(progress) : null,
  });
}

// --------------------------------------------------
// アカウント
// --------------------------------------------------

/**
 * アカウントを保存して、IDを返す。
 * 削除されたアカウントなど、IDのないものはnullを返す。
 * 同じアカウントが、PRではBot、コミットの作者ではUserとして返ることがあるため、User以外の種別を残す。
 */
export function saveUser(db: DatabaseSync, actor: Actor | null): number | null {
  if (!actor?.databaseId) return null;
  const { databaseId: id, login, __typename: type } = actor;
  db.prepare(
    `INSERT INTO users (id, login, type) VALUES (?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET login = excluded.login, type = excluded.type
       WHERE users.type = 'User' OR excluded.type <> 'User'`,
  ).run(id, login, type);
  return id;
}

// --------------------------------------------------
// 活動
// --------------------------------------------------

/** 保存先のデータベースと、リポジトリのID。 */
type Store = { db: DatabaseSync; id: string };
/** 活動のあった件。 */
type Subject = {
  /** URLの、リポジトリに続く部分。 */
  path: string;
  createdAt: string | null;
};

/** /{owner}/{repo}/から始まるURLのパスの、リポジトリに続く部分を返す。 */
const pathIn = (resourcePath: string) => resourcePath.split("/").slice(3).join("/");

/**
 * ほかの人からの、良い反応と悪い反応の数を返す。
 * upvoteCountは、書いた人自身の1票を含むため、除く。
 * 自動化のアカウントは自分に投票せず、自分の票は取り消せるため、0のこともある。
 */
function countReactions({
  author,
  reactions,
  upvoteCount = 0,
}: Reactable & { author: Actor | null }): { good: number; bad: number } {
  const found = (reactions.nodes ?? []).filter(
    ({ user }) => user === null || user.databaseId !== author?.databaseId,
  );
  const bad = found.filter(({ content }) => content === "THUMBS_DOWN").length;
  return { good: found.length - bad + Math.max(0, upvoteCount - 1), bad };
}

/** 件の活動を、1件保存する。 */
function saveActivity(
  { db, id }: Store,
  subject: Subject,
  activity: {
    kind: string;
    id: string;
    actor_id: number | null;
    acted_at: string | null;
    path: string;
    author_id?: number | null;
    characters?: number;
    good?: number;
    bad?: number;
  },
): void {
  upsert(db, "activities", {
    repository_id: id,
    subject: subject.path,
    subject_created_at: subject.createdAt,
    ...activity,
  });
}

/** 前に読んだときの、件の活動をすべて消す。 */
function clearActivities({ db, id }: Store, { path }: Subject): void {
  db.prepare("DELETE FROM activities WHERE repository_id = ? AND subject = ?").run(id, path);
}

/** pathにあるものに付いたリアクションを、書いた人と、書いた日時と一緒に保存する。 */
function saveReactions(
  store: Store,
  subject: Subject,
  { reactions }: Reactable,
  { path, author_id, createdAt }: Subject & { author_id: number | null },
): void {
  for (const reaction of reactions.nodes ?? []) {
    saveActivity(
      store,
      { path: subject.path, createdAt },
      {
        kind: "reaction",
        id: reaction.id,
        actor_id: saveUser(store.db, reaction.user),
        acted_at: reaction.createdAt,
        path,
        author_id,
      },
    );
  }
}

/** コメントかレビューと、そのリアクションを保存する。 */
function saveText(store: Store, subject: Subject, kind: "comment" | "review", text: Text): void {
  const path = pathIn(text.resourcePath);
  const author_id = saveUser(store.db, text.author);
  saveActivity(store, subject, {
    kind,
    // 同じPRの中で、コメントとレビューの番号が重なっても区別できるように、種類の名前を含む。
    id: path.split("#")[1]!,
    actor_id: author_id,
    acted_at: text.createdAt,
    path,
    characters: text.bodyText.length,
    ...countReactions(text),
  });
  saveReactions(store, subject, text, { path, author_id, createdAt: text.createdAt });
}

// --------------------------------------------------
// PRとIssue
// --------------------------------------------------

/** keyOfの値ごとに、最後の出来事を返す。 */
const lastBy = (events: Event[], keyOf: (event: Event) => string | undefined) =>
  new Map(events.map((event) => [keyOf(event), event]));

/** 取り消していないレビューの依頼の、相手ごとの最後のものを返す。 */
const reviewRequests = (events: Event[]): [string, Event][] =>
  [
    ...lastBy(
      events.filter(({ requestedReviewer }) => requestedReviewer !== undefined),
      ({ requestedReviewer }) => requestedReviewer?.id ?? "",
    ),
  ].flatMap(([reviewer, event]) =>
    event.__typename === "ReviewRequestedEvent" ? [[`reviewer ${reviewer}`, event]] : [],
  );

/** 今付いているラベル、今の担当者、レビューの依頼を、付けた人の活動として保存する。 */
function saveAssignments(store: Store, subject: Subject, item: Workable): void {
  const events = item.timelineItems.nodes ?? [];
  const labeled = lastBy(events, ({ label }) => label?.id);
  const assigned = lastBy(events, ({ assignee }) => assignee?.id);
  const found: [string, string, Event | undefined][] = [
    ...item.labels!.nodes.map(({ id }): [string, string, Event | undefined] => [
      "label",
      id,
      labeled.get(id),
    ]),
    ...item.assignedActors!.nodes.map(({ id }): [string, string, Event | undefined] => [
      "assign",
      `assignee ${id}`,
      assigned.get(id),
    ]),
    ...reviewRequests(events).map(([id, event]): [string, string, Event] => ["assign", id, event]),
  ];
  for (const [kind, id, event] of found) {
    // 付けた出来事の残っていないものは、付けた人が分からない。
    if (!event) continue;
    saveActivity(store, subject, {
      kind,
      id,
      actor_id: saveUser(store.db, event.actor),
      acted_at: event.createdAt,
      path: subject.path,
    });
  }
}

/** PRとIssueに共通の列を作る。 */
function workableColumns({ db, id }: Store, item: Workable) {
  const closing = (item.timelineItems.nodes ?? []).findLast(
    ({ __typename }) => __typename === "ClosedEvent",
  );
  // 開き直されたものは、閉じた人を残さない。
  const closed = item.closedAt === null ? undefined : closing;
  return {
    closed,
    columns: {
      repository_id: id,
      number: item.number,
      author_id: saveUser(db, item.author),
      created_at: item.createdAt,
      closed_at: item.closedAt,
      closer_id: saveUser(db, closed?.actor ?? null),
      characters: item.title.length + item.bodyText.length,
      ...countReactions(item),
    },
  };
}

/** PRかIssueの、コメント、リアクション、ラベル、担当を保存する。 */
function saveWorkableActivities(
  store: Store,
  subject: Subject,
  item: Workable,
  author_id: number | null,
): void {
  clearActivities(store, subject);
  saveReactions(store, subject, item, { ...subject, author_id });
  saveAssignments(store, subject, item);
  for (const comment of item.comments?.nodes ?? []) saveText(store, subject, "comment", comment);
}

/**
 * PRを保存する。
 * 翻訳のパスでは、コメントなどを読まないため、活動を変えない。
 */
function savePullRequest(store: Store, path: string, pullRequest: PullRequest): void {
  const { number, createdAt, reviews, reviewThreads } = pullRequest;
  if (path !== "") {
    if (!changesPath(pullRequest, path)) return;
    upsert(store.db, "path_pull_requests", { repository_id: store.id, path, number });
  }
  const { columns } = workableColumns(store, pullRequest);
  upsert(store.db, "pull_requests", {
    ...columns,
    state: pullRequest.state,
    merged_at: pullRequest.mergedAt,
    merge_commit_oid: pullRequest.mergeCommit?.oid ?? null,
    lines: pullRequest.additions + pullRequest.deletions,
  });
  if (path !== "") return;

  const subject = { path: `pull/${number}`, createdAt };
  saveWorkableActivities(store, subject, pullRequest, columns.author_id);
  for (const review of reviews?.nodes ?? []) saveText(store, subject, "review", review);
  for (const { comments } of reviewThreads?.nodes ?? []) {
    for (const comment of comments.nodes ?? []) saveText(store, subject, "comment", comment);
  }
}

function saveIssue(store: Store, issue: Issue): void {
  const { closed, columns } = workableColumns(store, issue);
  upsert(store.db, "issues", {
    ...columns,
    state: issue.closedAt === null ? "OPEN" : issue.stateReason,
    closed_automatically: Number(closed?.closer?.__typename !== undefined),
  });
  const subject = { path: `issues/${issue.number}`, createdAt: issue.createdAt };
  saveWorkableActivities(store, subject, issue, columns.author_id);
}

// --------------------------------------------------
// Discussion
// --------------------------------------------------

/** 選ばれた回答の列を作る。 */
function answerColumns({ db }: Store, discussion: Discussion, answer: Text | undefined) {
  const { good = null, bad = null } = answer ? countReactions(answer) : {};
  return {
    answer_id: answer ? discussion.answer!.databaseId : null,
    answerer_id: saveUser(db, answer?.author ?? null),
    answered_at: answer?.createdAt ?? null,
    chosen_at: discussion.answerChosenAt,
    answer_characters: answer?.bodyText.length ?? null,
    answer_good: good,
    answer_bad: bad,
  };
}

/** Discussionと、そのコメントを保存する。 */
function saveDiscussion(store: Store, discussion: Discussion): void {
  const { number, createdAt, title, bodyText, closed, stateReason } = discussion;
  const author_id = saveUser(store.db, discussion.author);
  const comments = (discussion.comments.nodes ?? []).flatMap((comment) => [
    comment,
    ...(comment.replies?.nodes ?? []),
  ]);
  // 選ばれた日時が分からなければ、どの月の点にするかを決められないため、ほかのコメントと同じに扱う。
  const answer =
    discussion.answerChosenAt === null
      ? undefined
      : comments.find(({ id }) => id === discussion.answer?.id);
  upsert(store.db, "discussions", {
    repository_id: store.id,
    number,
    author_id,
    created_at: createdAt,
    state: closed ? stateReason : "OPEN",
    characters: title.length + bodyText.length,
    ...countReactions(discussion),
    ...answerColumns(store, discussion, answer),
  });

  const subject = { path: `discussions/${number}`, createdAt };
  clearActivities(store, subject);
  saveReactions(store, subject, discussion, { ...subject, author_id });
  for (const comment of comments) {
    if (comment !== answer) {
      saveText(store, subject, "comment", comment);
      continue;
    }
    saveReactions(store, subject, comment, {
      path: pathIn(comment.resourcePath),
      author_id: saveUser(store.db, comment.author),
      createdAt: comment.createdAt,
    });
  }
}

// --------------------------------------------------
// コミット、リリース、フォーク、スター、ウォッチ
// --------------------------------------------------

/** コミットと、作者の全員を保存する。 */
function saveCommit({ db, id }: Store, commit: Commit, defaultBranch: string | undefined): void {
  const { oid } = commit;
  // 関連するPRを読んでいなければ、前に調べた結果を残す。
  db.prepare(
    `INSERT INTO commits
       (repository_id, oid, committed_at, authored_at, parent_count, lines, characters,
        pull_request_number)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET
       pull_request_number = COALESCE(excluded.pull_request_number, pull_request_number)`,
  ).run(
    id,
    oid,
    commit.committedDate,
    commit.authoredDate,
    commit.parents.totalCount,
    commit.additions + commit.deletions,
    commit.message.length,
    mergedNumber(commit, defaultBranch) ?? null,
  );
  for (const { user } of commit.authors.nodes ?? []) {
    const author_id = saveUser(db, user);
    if (author_id !== null) upsert(db, "commit_authors", { repository_id: id, oid, author_id });
  }
}

/** 公開されたリリースと、そのリアクションを保存する。 */
function saveRelease(store: Store, release: Release): void {
  if (release.isDraft) return;
  const { name, description, publishedAt } = release;
  const path = pathIn(release.resourcePath);
  const author_id = saveUser(store.db, release.author);
  const subject = { path, createdAt: null };
  clearActivities(store, subject);
  saveActivity(store, subject, {
    kind: "release",
    id: "",
    actor_id: author_id,
    acted_at: publishedAt,
    path,
    characters: (name ?? "").length + (description ?? "").length,
    ...countReactions(release),
  });
  saveReactions(store, subject, release, { path, author_id, createdAt: publishedAt });
}

/** リポジトリの全体への活動の、件。 */
const WHOLE: Subject = { path: "", createdAt: null };

/** ウォッチしている人を、今の全員に入れ替える。 */
function saveWatchers(store: Store, watchers: Actor[]): void {
  const { db, id } = store;
  db.prepare(
    "DELETE FROM activities WHERE repository_id = ? AND subject = '' AND kind = 'watch'",
  ).run(id);
  for (const watcher of watchers) {
    const actor_id = saveUser(db, watcher);
    saveActivity(store, WHOLE, {
      kind: "watch",
      id: String(actor_id),
      actor_id,
      acted_at: null,
      path: "watchers",
    });
  }
}

// --------------------------------------------------
// 1ページ分
// --------------------------------------------------

/**
 * リポジトリの1ページ分を保存する。
 * 翻訳のパスでは、パスのファイルを変えたPRだけを保存する。
 */
export function savePage(
  db: DatabaseSync,
  { id, path }: { id: string; path: string },
  page: RepositoryPage,
): void {
  const store = { db, id };
  for (const found of page.pullRequests?.nodes ?? []) savePullRequest(store, path, found);
  for (const found of page.issues?.nodes ?? []) saveIssue(store, found);
  for (const found of page.discussions?.nodes ?? []) saveDiscussion(store, found);
  for (const found of page.commits?.nodes ?? []) saveCommit(store, found, page.defaultBranch);
  for (const found of page.releases?.nodes ?? []) saveRelease(store, found);
  for (const { databaseId, createdAt, owner } of page.forks?.nodes ?? []) {
    saveActivity(store, WHOLE, {
      kind: "fork",
      id: String(databaseId),
      actor_id: saveUser(db, owner),
      acted_at: createdAt,
      path: "forks",
    });
  }
  for (const { createdAt, user } of page.stargazers?.nodes ?? []) {
    const actor_id = saveUser(db, user);
    saveActivity(store, WHOLE, {
      kind: "star",
      id: String(actor_id),
      actor_id,
      acted_at: createdAt,
      path: "stargazers",
    });
  }
  for (const comment of page.commitComments?.nodes ?? []) {
    const [commitPath] = pathIn(comment.resourcePath).split("#");
    const subject = { path: commitPath!, createdAt: comment.commit?.committedDate ?? null };
    saveText(store, subject, "comment", comment);
  }
  if (page.watchers) saveWatchers(store, page.watchers.nodes);
}

// --------------------------------------------------
// コミットの通ったPR
// --------------------------------------------------

/**
 * PRのマージでできたコミットにPRの番号を付け、PRを通ったかを調べていない残りを返す。
 * 作成者のアカウントが消えたPRなどは、コミットに関連するPRに出ないため、調べ終えたものにも付ける。
 * 点を付けない、マージコミットと、作者の分からないコミットは返さない。
 */
export function markMergeCommits(db: DatabaseSync, id: string): string[] {
  db.prepare(
    `UPDATE commits SET pull_request_number = number
     FROM pull_requests
     WHERE commits.repository_id = ? AND pull_requests.repository_id = ?
       AND commits.oid = merge_commit_oid`,
  ).run(id, id);
  return db
    .prepare(
      `SELECT oid FROM commits
       WHERE repository_id = ? AND pull_request_number IS NULL AND parent_count < 2
         AND (repository_id, oid) IN (SELECT repository_id, oid FROM commit_authors)`,
    )
    .all(id)
    .map(({ oid }) => oid as string);
}

/** コミットごとに、通ったPRの番号を保存する。 */
export function saveMergedNumbers(
  db: DatabaseSync,
  id: string,
  numbers: Map<string, number>,
): void {
  const update = db.prepare(
    "UPDATE commits SET pull_request_number = ? WHERE repository_id = ? AND oid = ?",
  );
  for (const [oid, number] of numbers) update.run(number, id, oid);
}
