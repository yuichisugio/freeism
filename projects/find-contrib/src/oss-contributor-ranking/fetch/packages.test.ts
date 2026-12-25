import { describe, expect, it } from "vite-plus/test";

import { fetchPackages } from "./packages.ts";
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
          // 親プロジェクトのスター数は使わない。
          raw("commons-io:commons-io", 70),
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
          ["apache/commons-io", 9],
        ]);
      },
    );

    expect(requested).toEqual([["o/a", "o/b", "apache/commons-io"]]);
    expect(packages.map(({ repository, stars }) => [repository, stars])).toEqual([
      ["o/a", 7],
      ["o/b", null],
      [null, null],
      ["apache/commons-io", 9],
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
