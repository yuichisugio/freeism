import type { ContributorCount, RepositoryActivity } from "../core/types.ts";
import type { Client, Result } from "./client.ts";

/** 使う項目だけの、commits.ecosyste.msの応答。 */
type CommitSummary = {
  /** 集計がまだないか、集計元でリポジトリが見つからなければnull。 */
  total_commits: number | null;
  last_synced_at: string | null;
  committers: { login: string | null; name: string; count: number }[];
};

/** 使う項目だけの、issues.ecosyste.msの応答。 */
type IssueSummary = {
  /** 集計がまだないか、集計元でリポジトリが見つからなければnull。 */
  pull_requests_count: number | null;
  last_synced_at: string | null;
  pull_request_authors: Record<string, number>;
  issue_authors: Record<string, number>;
};

/** GitHub名がなく、表示名にこの語を含むコミットは、自動化アカウントの活動とする。 */
const AUTOMATED_NAME_PART = "[bot]";

/**
 * 1リポジトリの、貢献者ごとのコミット、PR、Issueの件数を取得する。
 * メールアドレスと表示名は、戻り値に含めない。
 * @see ../../../docs/specification/v0.2/main.ja.md 貢献者の集計
 * @see ./contributors.test.ts
 */
export async function fetchActivity(client: Client, repository: string): Promise<RepositoryActivity> {
  const path = `api/v1/hosts/GitHub/repositories/${encodeURIComponent(repository)}`;
  const [commitResult, issueResult] = await Promise.all([
    client.json<CommitSummary>(`https://commits.ecosyste.ms/${path}`),
    client.json<IssueSummary>(`https://issues.ecosyste.ms/${path}`),
  ]);
  // 集計のない200は、件数が分からないので404と同じに扱う。
  const commits = availableBody(commitResult, (body) => body.total_commits !== null);
  const issues = availableBody(issueResult, (body) => body.pull_requests_count !== null);

  // キーは小文字のGitHub名。
  const contributors = new Map<string, ContributorCount>();
  /** 表記違いを合算し、最初に現れた表記を残す。 */
  function add(login: string, kind: "commits" | "pullRequests" | "issues", count: number) {
    const name = login.toLowerCase();
    const contributor = contributors.get(name) ?? { login, commits: 0, pullRequests: 0, issues: 0 };
    contributor[kind] += count;
    contributors.set(name, contributor);
  }

  let anonymousCommits = 0;
  let automatedCommits = 0;
  for (const { login, name, count } of commits?.committers ?? []) {
    if (login !== null) add(login, "commits", count);
    else if (name.toLowerCase().includes(AUTOMATED_NAME_PART)) automatedCommits += count;
    else anonymousCommits += count;
  }
  for (const [login, count] of Object.entries(issues?.pull_request_authors ?? {})) {
    add(login, "pullRequests", count);
  }
  for (const [login, count] of Object.entries(issues?.issue_authors ?? {})) add(login, "issues", count);

  return {
    repository,
    commitStatus: commits ? 200 : 404,
    issueStatus: issues ? 200 : 404,
    commitsSyncedAt: commits?.last_synced_at ?? null,
    issuesSyncedAt: issues?.last_synced_at ?? null,
    contributors: [...contributors.values()],
    anonymousCommits,
    automatedCommits,
    hidden: { commits: 0, pullRequests: 0, issues: 0 },
  };
}

/** 集計のある応答なら、本文を返す。 */
function availableBody<T>(result: Result<T>, isAvailable: (body: T) => boolean): T | undefined {
  return result.status === 200 && isAvailable(result.body) ? result.body : undefined;
}
