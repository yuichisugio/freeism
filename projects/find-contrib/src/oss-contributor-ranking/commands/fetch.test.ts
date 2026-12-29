import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { activity, formula, noOverrides } from "../core/testing.ts";
import type { Language, Overrides } from "../core/types.ts";
import { fakeClient, graphqlRequest } from "../fetch/testing.ts";
import { readSnapshot } from "../snapshot/snapshot.ts";
import { calculate, limitFormula } from "./calculate.ts";
import { fetchCommand, fetchSnapshot } from "./fetch.ts";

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

/** 既定ではElixirだけのスナップショットを作る。 */
function run(
  { client }: Pick<ReturnType<typeof services>, "client">,
  options: {
    overrides?: Overrides;
    languages?: Language[];
    limit?: number;
    topProfileCount?: number;
    log?: (line: string) => void;
  } = {},
) {
  const {
    overrides = noOverrides,
    languages = ["elixir"],
    limit,
    topProfileCount = 5000,
    log = () => {},
  } = options;
  return fetchSnapshot(
    {
      id: "test",
      formula: { ...formula, accounts: { ...formula.accounts, topProfileCount } },
      overrides,
      token: "test-token",
      languages,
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
    const lines: string[] = [];

    const first = await run(failed, { log: (line) => lines.push(line) });

    expect(first.manifest.failures).toEqual([
      { repository: "o/a", reason: expect.stringContaining("状態コード 500") },
    ]);
    expect([...first.activities.keys()]).toEqual(["o/b"]);
    expect(lines.at(-1)).toMatch(/1件.*同じコマンドをもう一度実行すると、失敗した分だけを取り直します/);

    const recovered = services({ a: { alice: 2 }, b: { alice: 1 } });
    lines.length = 0;
    const second = await run(recovered, { log: (line) => lines.push(line) });

    expect(lines.join()).not.toContain("もう一度");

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
// パッケージの取得の失敗
// --------------------------------------------------

/** ecosyste.msのパッケージの応答を作る。 */
const rawPackage = (name: string, direct: number, metadata: object | null) => ({
  name,
  repository_url: `https://github.com/o/${name}`,
  dependent_packages_count: direct,
  dependent_repos_count: 500,
  repo_metadata: metadata,
});

describe("パッケージの取得の失敗", () => {
  it("スターを引けないリポジトリを、その言語の上書きに足すと先へ進む", async () => {
    const setup = () =>
      fakeClient(({ host, searchParams }, init) => {
        if (host === "packages.ecosyste.ms") {
          return searchParams.get("page") === "1" ? [rawPackage("blocked", 900, null)] : [];
        }
        if (host !== "api.github.com") return undefined;
        if (!graphqlRequest(init).query.includes("stargazerCount")) return { data: {} };
        return { data: { n0: null }, errors: [{ type: "FORBIDDEN", path: ["n0"], message: "blocked" }] };
      });
    const entry = (language: Language) => ({ language, repository: "o/blocked", reason: "引けない" });

    await expect(run(setup())).rejects.toThrow("o/blocked");
    await expect(
      run(setup(), { overrides: { ...noOverrides, excludeRepositories: [entry("rust")] } }),
    ).rejects.toThrow("o/blocked");

    const excluded = await run(setup(), {
      overrides: { ...noOverrides, excludeRepositories: [entry("elixir")] },
    });
    expect([...excluded.activities.keys()]).toEqual([]);

    await rm(join(cache, "packages-elixir-f1.json"));
    const included = await run(setup(), {
      overrides: { ...noOverrides, includeRepositories: [entry("elixir")] },
    });
    expect([...included.activities.keys()]).toEqual(["o/blocked"]);
  });

  it("1つの言語が失敗しても、ほかの言語を最後まで取って保存してから投げる", async () => {
    const { client } = fakeClient(async ({ pathname, searchParams }) => {
      if (pathname.includes("crates.io")) return new Response("", { status: 500 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return searchParams.get("page") === "1"
        ? [rawPackage("a", 900, { full_name: "o/a", stargazers_count: 50 })]
        : [];
    });

    await expect(run({ client }, { languages: ["rust", "elixir"] })).rejects.toThrow("状態コード 500");

    expect((await readdir(cache)).sort()).toEqual(["activities", "packages-elixir-f1.json"]);
  });
});

// --------------------------------------------------
// パッケージ名によるリポジトリの対応付け
// --------------------------------------------------

describe("パッケージ名によるリポジトリの対応付け", () => {
  it("保存済みのパッケージを使い回す再実行にも、足した一覧と消した一覧が反映される", async () => {
    const setup = () =>
      fakeClient(({ host, searchParams }, init) => {
        if (host === "packages.ecosyste.ms") {
          return searchParams.get("page") === "1" ? [{ ...rawPackage("a", 900, null), repository_url: "" }] : [];
        }
        if (host !== "api.github.com") return undefined;
        return { data: graphqlRequest(init).query.includes("stargazerCount") ? { n0: { stargazerCount: 77 } } : {} };
      });
    const overrides: Overrides = {
      ...noOverrides,
      repositories: [{ language: "elixir", package: "a", repository: "real/a", reason: "URLが空" }],
    };

    const before = await run(setup());
    const rerun = setup();
    const added = await run(rerun, { overrides });
    const removed = await run(setup());

    expect(before.packages.map(({ repository }) => repository)).toEqual([null]);
    expect(rerun.urls.filter((url) => url.includes("packages.ecosyste.ms"))).toEqual([]);
    expect(added.packages.map(({ repository, stars }) => [repository, stars])).toEqual([["real/a", 77]]);
    expect([...added.activities.keys()]).toEqual(["real/a"]);
    expect(removed.packages.map(({ repository }) => repository)).toEqual([null]);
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

describe("Goの標本と補正", () => {
  it("保存済みの標本を使い、補正後の上限の順位の値を下回るまでページを取る", async () => {
    const goModules = [{ path: "example.com/o/m", version: "v1.0.0" }];
    // 直接の割合は、どのパッケージでも0.5になる。
    const usage = { "example.com/x": { direct: 1, indirect: 1 } };
    await writeFile(join(cache, "go-sample.json"), JSON.stringify({ modules: goModules, usage, missing: 0 }));
    const pages = [[1000, 900], [800, 700], [600, 500], [400, 300], [200, 100]];
    const { client, urls } = fakeClient(({ host, searchParams }) => {
      if (host === "api.github.com") return { data: {} };
      if (host !== "packages.ecosyste.ms") return undefined;
      return (pages[Number(searchParams.get("page")) - 1] ?? []).map((count) =>
        rawPackage(`p${count}`, count, { full_name: `o/p${count}`, stargazers_count: 50 }),
      );
    });

    // 2位の値は補正前なら900で2ページ目、補正後なら450で4ページ目で止まる。
    const { manifest, goUsage } = await run({ client }, { languages: ["go"], limit: 2 });

    expect(urls.filter((url) => url.includes("packages.ecosyste.ms"))).toHaveLength(4);
    expect(urls.filter((url) => url.includes("golang.org/") && !url.includes("ecosyste.ms"))).toEqual([]);
    expect(manifest.goModules).toEqual(goModules);
    expect(goUsage).toEqual(usage);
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

// --------------------------------------------------
// 非表示にする人の一覧
// --------------------------------------------------

describe("fetch --list", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("保存するスナップショットに一覧の人を残さず、名前を出さずに件数を出す", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-token");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const list = join(cache, "hidden.txt");
    // claudeは、config/overrides.jsonのautomationにある。
    await writeFile(list, "BOB\nclaude\n");
    const { client } = services({ a: { alice: 1, Bob: 2, claude: 4 }, b: { bob: 1 } });
    const lines: string[] = [];

    await fetchCommand(
      { id: "test", formula: "f1", languages: ["elixir"], list },
      { client, cacheDirectory: cache, snapshotsDirectory: cache, log: (line) => lines.push(line) },
    );

    const { manifest, activities, accounts } = await readSnapshot(join(cache, "test"));
    expect(manifest.hiddenListApplied).toBe(true);
    const saved = JSON.stringify([...activities.values(), accounts]).toLowerCase();
    expect(saved).not.toContain('"bob"');
    expect(saved).not.toContain('"claude"');
    // 自動化アカウントの4件は、非表示へ足さない。
    expect([...activities.values()].map(({ hidden }) => hidden.commits)).toEqual([2, 1]);

    const output = lines.join("\n");
    expect(output).toContain("非表示：一覧2件のうち、活動があったのは2件");
    expect(output).toContain("一覧の人が1件あります");
    expect(output.toLowerCase()).not.toContain("bob");
    expect(output).not.toContain("claude");
  });

  it.each([
    ["--listなしは、適用していないと記録する", false],
    ["空の一覧は、適用したと記録する", true],
  ])("%s", async (_name, withList) => {
    vi.stubEnv("GITHUB_TOKEN", "test-token");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const list = join(cache, "hidden.txt");
    await writeFile(list, "# 依頼なし\n");
    const { client } = services({ a: { alice: 1 } });

    await fetchCommand(
      { id: "test", formula: "f1", languages: ["elixir"], list: withList ? list : undefined },
      { client, cacheDirectory: cache, snapshotsDirectory: cache, log: () => {} },
    );

    expect((await readSnapshot(join(cache, "test"))).manifest.hiddenListApplied).toBe(withList);
  });
});
