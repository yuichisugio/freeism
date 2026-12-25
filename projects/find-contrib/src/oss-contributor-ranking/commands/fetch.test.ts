import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { activity, formula, noOverrides } from "../core/testing.ts";
import type { Overrides } from "../core/types.ts";
import { fakeClient, graphqlRequest } from "../fetch/testing.ts";
import { calculate, limitFormula } from "./calculate.ts";
import { fetchSnapshot } from "./fetch.ts";

let cache: string;
beforeEach(async () => {
  cache = await mkdtemp(join(tmpdir(), "fetch-"));
});
afterEach(async () => {
  await rm(cache, { recursive: true });
});

/** 直接利用数の多い順の、Elixirのパッケージの数。 */
const directDependents = { a: 900, b: 800, c: 700 };

type Profiles = Record<string, { name?: string; bio?: string }>;

/**
 * 全段階の応答を返すクライアントを作る。
 * commitsは、リポジトリごとのGitHub名とコミット数。
 * "error"なら、状態コード500を返す。
 */
function services(commits: Record<string, Record<string, number> | "error">, profiles: Profiles = {}) {
  const profileRequests: string[][] = [];
  const { client, urls } = fakeClient((url, init) => {
    if (url.host === "packages.ecosyste.ms") {
      if (url.searchParams.get("page") !== "1") return [];
      return Object.keys(commits).map((name) => ({
        name,
        repository_url: `https://github.com/o/${name}`,
        dependent_packages_count: directDependents[name as "a"],
        dependent_repos_count: 500,
        repo_metadata: { full_name: `o/${name}`, stargazers_count: 50 },
      }));
    }
    if (url.host === "api.github.com") {
      const logins = Object.values(graphqlRequest(init).variables);
      profileRequests.push(logins);
      return {
        data: Object.fromEntries(
          logins.map((login, i) => [`n${i}`, profiles[login] ? { databaseId: 1, ...profiles[login] } : null]),
        ),
      };
    }
    if (url.host === "commits.ecosyste.ms") {
      const committers = commits[decodeURIComponent(url.pathname).split("/").at(-1)!]!;
      if (committers === "error") return new Response("", { status: 500 });
      return {
        total_commits: 1,
        last_synced_at: null,
        committers: Object.entries(committers).map(([login, count]) => ({
          login,
          name: "Alice",
          email: "alice@example.com",
          count,
        })),
      };
    }
    return undefined;
  });

  /** 指定したホストへ通信したURLを返す。 */
  const urlsOf = (host: string) => urls.filter((url) => new URL(url).host === host);
  return { client, urls, urlsOf, profileRequests };
}

/** Elixirだけのスナップショットを作る。 */
function run(
  { client }: Pick<ReturnType<typeof services>, "client">,
  options: { overrides?: Overrides; limit?: number; topProfileCount?: number; log?: (line: string) => void } = {},
) {
  const { overrides = noOverrides, limit, topProfileCount = 5000, log = () => {} } = options;
  return fetchSnapshot(
    {
      id: "test",
      formula: { ...formula, accounts: { ...formula.accounts, topProfileCount } },
      overrides,
      token: "test-token",
      languages: ["elixir"],
      limit,
    },
    { client, cacheDirectory: cache, log },
  );
}

// --------------------------------------------------
// 貢献者データの保存と再開
// --------------------------------------------------

describe("貢献者データの保存と再開", () => {
  it("保存済みのOSSを取り直さず、途中で切れた保存ファイルは取り直す", async () => {
    await mkdir(join(cache, "activities"));
    await writeFile(join(cache, "activities/o%2Fa.json"), JSON.stringify(activity("o/a", { saved: 5 })));
    await writeFile(join(cache, "activities/o%2Fb.json"), '{"repository":"o/b","contri');
    const service = services({ a: { fresh: 1 }, b: { fresh: 1 } });

    const { activities } = await run(service);

    expect(service.urlsOf("commits.ecosyste.ms")).toEqual([
      "https://commits.ecosyste.ms/api/v1/hosts/GitHub/repositories/o%2Fb",
    ]);
    expect([...activities.values()].map(({ contributors }) => contributors[0]!.login)).toEqual(["saved", "fresh"]);
  });

  it("取得に失敗したOSSを記録して残りを続け、再実行では失敗したものだけを取り直す", async () => {
    const failed = services({ a: "error", b: { alice: 1 } });

    const first = await run(failed);

    expect(first.manifest.failures).toEqual([
      { repository: "o/a", reason: expect.stringContaining("状態コード 500") },
    ]);
    expect([...first.activities.keys()]).toEqual(["o/b"]);

    const recovered = services({ a: { alice: 2 }, b: { alice: 1 } });
    const second = await run(recovered);

    expect(second.manifest.failures).toEqual([]);
    expect([...second.activities.keys()]).toEqual(["o/a", "o/b"]);
    expect(recovered.urlsOf("packages.ecosyste.ms")).toEqual([]);
    expect(recovered.urlsOf("commits.ecosyste.ms")).toHaveLength(1);
  });

  it("メールアドレス、表示名、自己紹介、トークンを保存も出力もしない", async () => {
    const lines: string[] = [];
    const service = services({ a: { "ci-alice": 3 } }, { "ci-alice": { name: "Alice", bio: "secret bio" } });

    const snapshot = await run(service, { log: (line) => lines.push(line) });

    const names = await readdir(cache, { recursive: true });
    const saved = await Promise.all(
      names.filter((name) => name.endsWith(".json")).map((name) => readFile(join(cache, name), "utf8")),
    );
    expect(saved).toHaveLength(2);
    const text = [...saved, ...lines, JSON.stringify({ ...snapshot, activities: [...snapshot.activities] })].join();
    expect(text).not.toMatch(/@example\.com|Alice|secret bio|test-token/);
  });
});

// --------------------------------------------------
// 対象の範囲
// --------------------------------------------------

describe("対象の範囲", () => {
  it("件数の制限を候補と計算の両方に使い、パッケージの保存を制限なしの実行と分ける", async () => {
    const commits = { a: { x: 1 }, b: { x: 1 }, c: { x: 1 } };

    const limited = await run(services(commits), { limit: 2 });
    const full = await run(services(commits));

    // 候補は、制限の1.3倍を切り捨てた2件になる。
    expect([...limited.activities.keys()]).toEqual(["o/a", "o/b"]);
    expect([...full.activities.keys()]).toEqual(["o/a", "o/b", "o/c"]);
    expect((await readdir(cache)).sort()).toEqual([
      "activities",
      "packages-elixir-f1-limit2.json",
      "packages-elixir-f1.json",
    ]);
    expect(calculate(limited, limitFormula(formula, 2), noOverrides).oss).toHaveLength(2);
  });

  it("最後の直接利用数が候補の上限の順位の値を下回るまで、ページを取る", async () => {
    const pages = [[900, 800], [700, 600], [500, 400], [300]];
    const { client, urls } = fakeClient(({ host, searchParams }) => {
      if (host !== "packages.ecosyste.ms") return host === "api.github.com" ? { data: {} } : undefined;
      const page = Number(searchParams.get("page"));
      return (pages[page - 1] ?? []).map((count) => ({
        // 700と600は、900と同じリポジトリに入る。
        name: `p${count}`,
        repository_url: `https://github.com/o/${page === 2 ? 900 : count}`,
        dependent_packages_count: count,
        dependent_repos_count: 500,
        repo_metadata: { full_name: `o/${page === 2 ? 900 : count}`, stargazers_count: 50 },
      }));
    });

    // 上限は3 × 1.3を切り捨てた3件で、3位の500は3ページ目で決まる。
    await run({ client }, { limit: 3 });

    expect(urls.filter((url) => url.includes("packages.ecosyste.ms"))).toHaveLength(3);
  });
});

// --------------------------------------------------
// 自動化アカウントの判定
// --------------------------------------------------

describe("自動化アカウントの判定", () => {
  it("自動化風の名前を先に判定し、[bot]と上書きにあるものは照会しない", async () => {
    const service = services(
      { a: { "x-bot": 9, "Y-bot": 8, "dependabot[bot]": 7, "z-bot": 6, "w-bot": 5 } },
      { "x-bot": { name: "Release bot" }, "Y-bot": { name: "Yoko" } },
    );
    const overrides: Overrides = {
      ...noOverrides,
      automation: [{ login: "Z-Bot", reason: "既知" }],
      human: [{ login: "W-Bot", reason: "本人の報告" }],
    };

    const { accounts } = await run(service, { overrides });

    expect(service.profileRequests).toEqual([["x-bot", "Y-bot"]]);
    expect(accounts).toEqual([
      { login: "x-bot", id: 1, verdict: "automation", reason: "名前に『bot』がある" },
      { login: "Y-bot", id: 1, verdict: "human", reason: expect.any(String) },
    ]);
  });

  it("除外で繰り上がった人も含めて、上位に未確認の人がいなくなるまで1人1回ずつ確かめる", async () => {
    const service = services(
      { a: { first: 9, second: 8, third: 7, fourth: 6 } },
      { first: { bio: "I am a bot" }, second: { bio: "" }, third: { bio: "I am a bot" }, fourth: { bio: "" } },
    );

    const { accounts } = await run(service, { topProfileCount: 2 });

    expect(service.profileRequests).toEqual([["first", "second"], ["third"], ["fourth"]]);
    expect(accounts.map(({ login, verdict }) => [login, verdict])).toEqual([
      ["first", "automation"],
      ["second", "human"],
      ["third", "automation"],
      ["fourth", "human"],
    ]);
  });
});
