import { describe, expect, it } from "vite-plus/test";

import { pkg } from "../core/testing.ts";
import { applyRepositoryOverrides, fetchPackages } from "./packages.ts";
import { fakeClient } from "./testing.ts";

/** ecosyste.msのパッケージの応答を作る。 */
function raw(name: string, direct: number | null, values: object = {}) {
  return {
    name,
    repository_url: `https://github.com/O/${name}`,
    dependent_packages_count: direct,
    dependent_repos_count: 500,
    repo_metadata: { full_name: `O/${name}`, stargazers_count: 50 },
    ...values,
  };
}

const noStars = async () => new Map<string, number | null>();

/** 並び順ごとのページを返すクライアントを作る。 */
function pagedClient(pages: Record<string, unknown[][]>) {
  return fakeClient(
    ({ searchParams }) => pages[searchParams.get("sort")!]![Number(searchParams.get("page")) - 1] ?? [],
  );
}

/** 通信した並び順とページを返す。 */
const visited = (urls: string[]) =>
  urls.map((url) => {
    const { searchParams } = new URL(url);
    return `${searchParams.get("sort")} ${searchParams.get("page")}`;
  });

describe("fetchPackages", () => {
  it("needsMoreがfalseになったら、次のページを取らない", async () => {
    const { client, urls } = pagedClient({
      dependent_packages_count: [[raw("a", 90), raw("b", 50)], [raw("c", 40), raw("d", 9)], [raw("e", 8)]],
    });
    const calls: [number, number][] = [];

    const packages = await fetchPackages(
      client,
      "rust",
      "crates.io",
      (found, lastDirect) => {
        calls.push([found.length, lastDirect]);
        return lastDirect >= 10;
      },
      noStars,
    );

    expect(calls).toEqual([
      [2, 50],
      [4, 9],
    ]);
    expect(urls).toEqual([
      "https://packages.ecosyste.ms/api/v1/registries/crates.io/packages?sort=dependent_packages_count&order=desc&per_page=100&page=1",
      "https://packages.ecosyste.ms/api/v1/registries/crates.io/packages?sort=dependent_packages_count&order=desc&per_page=100&page=2",
    ]);
    expect(packages[0]).toEqual({
      language: "rust",
      name: "a",
      repository: "o/a",
      directDependents: 90,
      dependentRepositories: 500,
      stars: 50,
    });
  });

  it("空のページが来たら終わる", async () => {
    const { client, urls } = pagedClient({ dependent_packages_count: [[raw("a", 90)]] });

    const packages = await fetchPackages(client, "rust", "crates.io", () => true, noStars);

    expect(packages).toHaveLength(1);
    expect(urls).toHaveLength(2);
  });

  it("GitHubに対応付いたものだけ、欠けたスター数をページごとに補う", async () => {
    const { client } = pagedClient({
      dependent_packages_count: [
        [
          raw("a", 90, { repo_metadata: null }),
          raw("b", 80, { repo_metadata: {} }),
          raw("c", null, { repository_url: "", repo_metadata: {}, dependent_repos_count: null }),
          // 別のリポジトリのスター数は使わない。
          raw("e", 70, {
            repository_url: "https://gitbox.apache.org/repos/asf/e.git",
            repo_metadata: { full_name: "apache/parent", stargazers_count: 50 },
          }),
          raw("d", 60),
        ],
      ],
    });
    const requested: string[][] = [];

    const packages = await fetchPackages(
      client,
      "java",
      "repo1.maven.org",
      (found) => {
        expect(found[0]!.stars).toBe(7);
        return false;
      },
      async (repositories) => {
        requested.push(repositories);
        return new Map([
          ["o/a", 7],
          ["o/b", null],
          ["apache/e", 9],
        ]);
      },
    );

    expect(requested).toEqual([["o/a", "o/b", "apache/e"]]);
    expect(packages.map(({ repository, stars }) => [repository, stars])).toEqual([
      ["o/a", 7],
      ["o/b", null],
      [null, null],
      ["apache/e", 9],
      ["o/d", 50],
    ]);
    expect(packages[2]).toMatchObject({ directDependents: 0, dependentRepositories: 0 });
  });

  it("Rubyは利用リポジトリ数の順でも100を下回るまで取り、重なりを1件にする", async () => {
    const { client, urls } = pagedClient({
      dependent_repos_count: [
        [raw("a", 90, { dependent_repos_count: 900 }), raw("b", 1, { dependent_repos_count: 100 })],
        [raw("c", 2, { dependent_repos_count: 99 })],
        [raw("z", 1, { dependent_repos_count: 98 })],
      ],
      dependent_packages_count: [[raw("d", 95), raw("a", 90)]],
    });

    const packages = await fetchPackages(client, "ruby", "rubygems.org", () => false, noStars);

    expect(packages.map(({ name }) => name).sort()).toEqual(["a", "b", "c", "d"]);
    expect(visited(urls).sort()).toEqual([
      "dependent_packages_count 1",
      "dependent_repos_count 1",
      "dependent_repos_count 2",
    ]);
  });

  it("必ず候補に含めるリポジトリがページになければ、同じ名前のパッケージを取る", async () => {
    const { client, urls } = fakeClient(({ pathname }) =>
      pathname.endsWith("/packages") ? [raw("a", 90)] : raw("x", 5),
    );

    const packages = await fetchPackages(client, "php", "packagist.org", () => false, noStars, ["o/a", "o/x"]);

    expect(packages.map(({ repository }) => repository)).toEqual(["o/a", "o/x"]);
    expect(urls.slice(1)).toEqual(["https://packages.ecosyste.ms/api/v1/registries/packagist.org/packages/o%2Fx"]);
  });

  it("ページの404は、空とみなさずに投げる", async () => {
    const { client } = fakeClient(() => undefined);

    await expect(fetchPackages(client, "rust", "crates.io", () => true, noStars)).rejects.toThrow("404");
  });
});

describe("applyRepositoryOverrides", () => {
  const entry = { language: "java" as const, package: "a:lib", repository: "o/lib", reason: "理由" };

  /** 上書きを当て、スター数を引いたリポジトリも返す。 */
  async function apply(packages: Parameters<typeof applyRepositoryOverrides>[0]) {
    const requested: string[][] = [];
    const result = await applyRepositoryOverrides(packages, [entry], async (repositories) => {
      requested.push(repositories);
      return new Map(repositories.map((repository) => [repository, 7]));
    });
    return { result, requested };
  }

  it.each([null, "o/parent"])("取得元のリポジトリが %s でも、一覧のものに替えてスター数を引く", async (repository) => {
    const record = pkg({ language: "java", name: "a:lib", repository, stars: 900 });

    const { result, requested } = await apply([record]);

    expect(result).toEqual([{ ...record, repository: "o/lib", stars: 7 }]);
    expect(requested).toEqual([["o/lib"]]);
  });

  it("言語か名前が違うものと、すでに同じリポジトリのものは変えない", async () => {
    const packages = [
      pkg({ language: "rust", name: "a:lib", repository: null, stars: null }),
      pkg({ language: "java", name: "A:Lib", repository: null, stars: null }),
      pkg({ language: "java", name: "a:lib", repository: "o/lib", stars: 900 }),
    ];

    const { result, requested } = await apply(packages);

    expect(result).toEqual(packages);
    expect(requested.flat()).toEqual([]);
  });
});
