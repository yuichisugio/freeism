import { describe, expect, it } from "vite-plus/test";

import { fetchActivity } from "./contributors.ts";
import { fakeClient } from "./testing.ts";

const commits = {
  total_commits: 14,
  last_synced_at: "2026-12-22T01:52:57.462Z",
  committers: [
    { login: "A", name: "Alice", email: "a@example.com", count: 3 },
    { login: null, name: "Bob", email: "b@example.com", count: 2 },
    { login: null, name: "dependabot[bot]", email: "c@example.com", count: 9 },
  ],
};
const issues = {
  pull_requests_count: 3,
  last_synced_at: "2026-11-17T12:21:11.317Z",
  pull_request_authors: { a: 2, C: 1 },
  issue_authors: { C: 4 },
};

/** コミット側とIssue側の応答を指定して、o/rの貢献者データを取る。 */
function fetchWith(commitBody: unknown, issueBody: unknown) {
  const { client, urls } = fakeClient(({ host }) =>
    host === "commits.ecosyste.ms" ? commitBody : issueBody,
  );
  return { activity: fetchActivity(client, "o/r"), urls };
}

describe("fetchActivity", () => {
  it("メールアドレスと表示名を残さず、匿名の[bot]を分ける", async () => {
    const activity = await fetchWith(commits, undefined).activity;

    expect(activity).toMatchObject({
      anonymousCommits: 2,
      automatedCommits: 9,
      contributors: [{ login: "A", commits: 3 }],
    });
    expect(JSON.stringify(activity)).not.toMatch(/@example\.com|Alice|Bob/);
  });

  it("コミット、PR、Issueを、GitHub名の大文字と小文字を区別せずに合算する", async () => {
    const { activity, urls } = fetchWith(
      { ...commits, committers: [...commits.committers, { login: "a", name: "Alice", email: "", count: 1 }] },
      issues,
    );

    expect(await activity).toEqual({
      repository: "o/r",
      commitStatus: 200,
      issueStatus: 200,
      commitsSyncedAt: "2026-12-22T01:52:57.462Z",
      issuesSyncedAt: "2026-11-17T12:21:11.317Z",
      contributors: [
        { login: "A", commits: 4, pullRequests: 2, issues: 0 },
        { login: "C", commits: 0, pullRequests: 1, issues: 4 },
      ],
      anonymousCommits: 2,
      automatedCommits: 9,
      hidden: { commits: 0, pullRequests: 0, issues: 0 },
    });
    expect(urls).toEqual([
      "https://commits.ecosyste.ms/api/v1/hosts/GitHub/repositories/o%2Fr",
      "https://issues.ecosyste.ms/api/v1/hosts/GitHub/repositories/o%2Fr",
    ]);
  });

  it("Issue側だけが404なら、コミットだけを使う", async () => {
    expect(await fetchWith(commits, undefined).activity).toMatchObject({
      commitStatus: 200,
      issueStatus: 404,
      issuesSyncedAt: null,
      contributors: [{ login: "A", commits: 3, pullRequests: 0, issues: 0 }],
    });
  });

  it("200でも集計がなければ、404と同じに扱う", async () => {
    const activity = await fetchWith(
      { total_commits: null, last_synced_at: "2026-12-24T10:47:31.873Z", committers: [] },
      { pull_requests_count: null, last_synced_at: null, pull_request_authors: {}, issue_authors: {} },
    ).activity;

    expect(activity).toMatchObject({
      commitStatus: 404,
      issueStatus: 404,
      commitsSyncedAt: null,
      contributors: [],
    });
  });

  it("片方の取得に失敗したら、404とみなさずに投げる", async () => {
    const failure = () => new Response("", { status: 500 });
    const { client } = fakeClient(({ host }) => (host === "commits.ecosyste.ms" ? commits : failure()));

    await expect(fetchActivity(client, "o/r")).rejects.toThrow("状態コード 500");
  });
});
