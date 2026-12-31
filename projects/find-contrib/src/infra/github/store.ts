/**
 * 応答から残す項目を選んで保存する。
 * どの関数も、トランザクションの中で呼ぶ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「保存する内容」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import {
  type Actor,
  changesPath,
  isMerged,
  type ListedRepository,
  type Repository,
  type RepositoryPage,
} from "./api.ts";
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
// 貢献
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

/**
 * リポジトリの1ページ分の貢献を保存する。
 * 翻訳のパスでは、パスのファイルを変えたPRだけを保存する。
 */
export function savePage(
  db: DatabaseSync,
  { id, path }: { id: string; path: string },
  page: RepositoryPage,
): void {
  for (const pullRequest of page.pullRequests?.nodes ?? []) {
    const { number, author, mergedAt, mergeCommit, reviews } = pullRequest;
    const key = { repository_id: id, number };
    if (path !== "") {
      if (!changesPath(pullRequest, path)) continue;
      upsert(db, "path_pull_requests", { ...key, path });
    }
    const author_id = saveUser(db, author);
    const merge_commit_oid = mergeCommit?.oid ?? null;
    upsert(db, "pull_requests", { ...key, author_id, merged_at: mergedAt, merge_commit_oid });
    for (const review of reviews?.nodes ?? []) {
      const reviewer_id = saveUser(db, review.author);
      if (reviewer_id !== null) upsert(db, "reviews", { ...key, reviewer_id });
    }
  }

  const deleteIssue = db.prepare("DELETE FROM issues WHERE repository_id = ? AND number = ?");
  for (const { number, author, closedAt, stateReason } of page.issues?.nodes ?? []) {
    if (stateReason === "COMPLETED") {
      const author_id = saveUser(db, author);
      upsert(db, "issues", { repository_id: id, number, author_id, closed_at: closedAt });
    } else {
      // 前に読んだときは、完了だったかもしれない。
      deleteIssue.run(id, number);
    }
  }

  for (const { number, author, answer, answerChosenAt } of page.discussions?.nodes ?? []) {
    // どの月の点にするかを決められない。
    if (answerChosenAt === null) continue;
    upsert(db, "discussion_answers", {
      repository_id: id,
      number,
      comment_id: answer.databaseId,
      asker_id: saveUser(db, author),
      author_id: saveUser(db, answer.author),
      chosen_at: answerChosenAt,
    });
  }

  const saveCommit = db.prepare(
    `INSERT INTO commits
       (repository_id, oid, author_id, committed_at, parent_count, via_pull_request)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET author_id = excluded.author_id,
       via_pull_request = COALESCE(excluded.via_pull_request, via_pull_request)`,
  );
  for (const commit of page.commits?.nodes ?? []) {
    const merged = isMerged(commit, page.defaultBranch);
    // 関連するPRを読んでいなければ、前に調べた結果を残す。
    saveCommit.run(
      id,
      commit.oid,
      saveUser(db, commit.author.user),
      commit.committedDate,
      commit.parents.totalCount,
      merged === undefined ? null : Number(merged),
    );
  }
}

/**
 * PRのマージでできたコミットに印を付け、PRを通ったかを調べていない残りを返す。
 * 作成者のアカウントが消えたPRなどは、コミットに関連するPRに出ないため、調べ終えたものにも付ける。
 * 点を付けない、マージコミットと、作者の分からないコミットは返さない。
 */
export function markMergeCommits(db: DatabaseSync, id: string): string[] {
  db.prepare(
    `UPDATE commits SET via_pull_request = 1
     WHERE repository_id = ?
       AND oid IN (SELECT merge_commit_oid FROM pull_requests WHERE repository_id = ?)`,
  ).run(id, id);
  return db
    .prepare(
      `SELECT oid FROM commits
       WHERE repository_id = ? AND via_pull_request IS NULL
         AND parent_count < 2 AND author_id IS NOT NULL`,
    )
    .all(id)
    .map(({ oid }) => oid as string);
}

/** コミットごとに、mergedにあるかを、PRを通ったかとして保存する。 */
export function saveMerged(
  db: DatabaseSync,
  id: string,
  oids: string[],
  merged: Set<string>,
): void {
  const update = db.prepare(
    "UPDATE commits SET via_pull_request = ? WHERE repository_id = ? AND oid = ?",
  );
  for (const oid of oids) update.run(Number(merged.has(oid)), id, oid);
}
