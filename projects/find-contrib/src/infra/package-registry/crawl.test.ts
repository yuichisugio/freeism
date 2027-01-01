/** @see ./crawl.ts */
import { describe, expect, it } from "vite-plus/test";

import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import { crawlDownloads } from "./crawl.ts";
import { fakeRegistries } from "./testing.ts";

const NOW = new Date("2026-12-10T00:00:00Z");
const NPM = "https://api.npmjs.org/downloads/point/2026-11-01:2026-11-30/";
const CRAN = "https://cranlogs.r-pkg.org/downloads/total/2026-11-01:2026-11-30/";
const CRAN_LAST_DAY = "https://cranlogs.r-pkg.org/downloads/total/last-day";
const CRAN_READY = { [CRAN_LAST_DAY]: [{ end: "2026-12-30" }] };
const NUGET_SEARCH =
  "https://azuresearch-usnc.nuget.org/query?prerelease=true&semVerLevel=2.0.0&q=packageid:";
const NUGET_REGISTRATION = "https://api.nuget.org/v3/registration5-gz-semver2/";

/** 取得して、保存した行を返す。 */
async function crawl(
  packages: string[],
  answers: Record<string, unknown>,
  {
    db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url)),
    month = "2026-11",
    now = NOW,
    refreshBefore = "",
  } = {},
) {
  const { client, requests } = fakeRegistries(answers);
  await crawlDownloads({
    db,
    createClient: client,
    month,
    packages,
    refreshBefore,
    now: () => now,
  });
  const rows = db
    .prepare("SELECT package, month, downloads, basis FROM downloads ORDER BY package, month")
    .all()
    .map((row) => ({ ...row }));
  return { rows, requests, db };
}

/** 1つのパッケージの、ダウンロード数と数え方を返す。 */
async function read(name: string, answers: Record<string, unknown>) {
  const { rows } = await crawl([name], answers);
  const { downloads, basis } = rows[0]!;
  return { downloads, basis };
}

describe("指定した月の合計を読む管理ツール", () => {
  it("npmは、期間の合計を読む。scopeの付いた名前もそのまま送る", async () => {
    const answers = { [`${NPM}@hono/node-server`]: { downloads: 123 } };
    await expect(read("npm:@hono/node-server", answers)).resolves.toEqual({
      downloads: 123,
      basis: "month",
    });
  });

  it("JSRは、指定した月の、すべての種類を足す", async () => {
    const at = (day: string, kind: string, count: number) => ({
      timeBucket: `${day}T00:00:00Z`,
      kind,
      count,
    });
    const answers = {
      "https://api.jsr.io/scopes/hono/packages/hono/downloads": {
        total: [
          at("2026-10-31", "jsr_meta", 1000),
          at("2026-11-01", "jsr_meta", 10),
          at("2026-11-01", "npm_tarball", 5),
          at("2026-11-30", "jsr_meta", 20),
          at("2026-12-01", "jsr_meta", 1000),
        ],
      },
    };
    await expect(read("jsr:@hono/hono", answers)).resolves.toEqual({
      downloads: 35,
      basis: "month",
    });
  });

  it("PyPIは、指定した月の日ごとの数を足す。名前は小文字にする", async () => {
    const answers = {
      "https://pypistats.org/api/packages/django/overall?mirrors=false": {
        data: [
          { date: "2026-10-31", downloads: 1000 },
          { date: "2026-11-01", downloads: 10 },
          { date: "2026-11-30", downloads: 20 },
        ],
      },
    };
    await expect(read("pypi:Django", answers)).resolves.toEqual({ downloads: 30, basis: "month" });
  });

  it("crates.ioは、版ごとの数と、ほかの版の数を足す", async () => {
    const answers = {
      "https://crates.io/api/v1/crates/serde/downloads": {
        version_downloads: [
          { date: "2026-11-01", downloads: 10 },
          { date: "2026-11-01", downloads: 20 },
          { date: "2026-12-01", downloads: 1000 },
        ],
        meta: {
          extra_downloads: [
            { date: "2026-10-31", downloads: 1000 },
            { date: "2026-11-30", downloads: 3 },
          ],
        },
      },
    };
    await expect(read("crates:serde", answers)).resolves.toEqual({
      downloads: 33,
      basis: "month",
    });
  });

  it("Packagistは、日ごとの数を足す", async () => {
    const answers = {
      "https://packagist.org/packages/monolog/monolog/stats/all.json?average=daily&from=2026-11-01&to=2026-11-30":
        { values: { "monolog/monolog": [10, 20, 30] } },
    };
    await expect(read("packagist:monolog/monolog", answers)).resolves.toEqual({
      downloads: 60,
      basis: "month",
    });
  });

  it("CRANは、期間の合計を読む", async () => {
    const answers = { ...CRAN_READY, [`${CRAN}ggplot2`]: [{ downloads: 40 }] };
    await expect(read("cran:ggplot2", answers)).resolves.toEqual({ downloads: 40, basis: "month" });
  });

  it("CRANの月の最後の日がまだ公開されていなければ、保存せずにエラーにする", async () => {
    const answers = {
      [`${CRAN}ggplot2`]: [{ downloads: 40 }],
      [CRAN_LAST_DAY]: [{ end: "2026-11-29" }],
    };
    await expect(read("cran:ggplot2", answers)).rejects.toThrow(/2026-11-29/);
  });

  it("CRANで0件なら、パッケージがあることを確かめる", async () => {
    const zero = { ...CRAN_READY, [`${CRAN}quiet`]: [{ downloads: 0 }] };
    await expect(
      read("cran:quiet", { ...zero, "https://crandb.r-pkg.org/quiet": { Package: "quiet" } }),
    ).resolves.toEqual({ downloads: 0, basis: "month" });
    await expect(read("cran:quiet", zero)).rejects.toThrow(/cran:quiet/);
  });

  it("CRANは、使えない文字のある名前に404を返すため、見つからないとする", async () => {
    await expect(read("cran:no-such", CRAN_READY)).rejects.toThrow(
      /見つからないパッケージ.*cran:no-such/,
    );
  });
});

describe("指定した月を読めない管理ツール", () => {
  it("Homebrewは、直近30日の、オプション付きの名前の行も足す", async () => {
    const answers = {
      "https://formulae.brew.sh/api/formula/jq.json": {
        analytics: { install: { "30d": { jq: 100, "jq --HEAD": 2 }, "90d": { jq: 999 } } },
      },
    };
    await expect(read("homebrew:jq", answers)).resolves.toEqual({
      downloads: 102,
      basis: "recent",
    });
  });

  it("Homebrewのcaskは、cask/を付けて指定する", async () => {
    const answers = {
      "https://formulae.brew.sh/api/cask/firefox.json": {
        analytics: { install: { "30d": { firefox: 7 } } },
      },
    };
    await expect(read("homebrew:cask/firefox", answers)).resolves.toEqual({
      downloads: 7,
      basis: "recent",
    });
  });

  it("pub.devは、直近30日の数を読む", async () => {
    const answers = { "https://pub.dev/api/packages/http/score": { downloadCount30Days: 55 } };
    await expect(read("pub:http", answers)).resolves.toEqual({ downloads: 55, basis: "recent" });
  });

  it("pub.devに公開したばかりで、数がまだなければ、0とする", async () => {
    const answers = { "https://pub.dev/api/packages/new/score": { downloadCount30Days: null } };
    await expect(read("pub:new", answers)).resolves.toEqual({ downloads: 0, basis: "recent" });
  });

  it("Hexは、直近90日の数を3で割る", async () => {
    const answers = { "https://hex.pm/api/packages/jason": { downloads: { recent: 100 } } };
    await expect(read("hex:jason", answers)).resolves.toEqual({ downloads: 33, basis: "recent" });
  });
});

describe("累計の1か月の平均を読む管理ツール", () => {
  /** NOWの10か月（304.375日）前。 */
  const TEN_MONTHS_AGO = new Date(NOW.getTime() - 304.375 * 86_400_000).toISOString();

  it("RubyGemsは、いちばん古い版を公開してからの月数で割る", async () => {
    const answers = {
      "https://rubygems.org/api/v1/gems/rails.json": { downloads: 1000 },
      "https://rubygems.org/api/v1/versions/rails.json": [
        { created_at: "2026-11-01T00:00:00.000Z" },
        { created_at: TEN_MONTHS_AGO },
      ],
    };
    await expect(read("rubygems:rails", answers)).resolves.toEqual({
      downloads: 100,
      basis: "average",
    });
  });

  it("NuGetは、公開を取り下げた版を除いて、最初の公開日を探す", async () => {
    const page = (published: string[]) => ({
      items: published.map((one) => ({ catalogEntry: { published: one } })),
    });
    const answers = {
      [`${NUGET_SEARCH}Serilog`]: { data: [{ totalDownloads: 1000 }] },
      // 版が多いパッケージは、ページを別に読む。
      [`${NUGET_REGISTRATION}serilog/index.json`]: {
        items: [{ "@id": `${NUGET_REGISTRATION}serilog/page/1.json` }, page([TEN_MONTHS_AGO])],
      },
      [`${NUGET_REGISTRATION}serilog/page/1.json`]: page(["1900-01-01T00:00:00+00:00"]),
    };
    await expect(read("nuget:Serilog", answers)).resolves.toEqual({
      downloads: 100,
      basis: "average",
    });
  });

  it("NuGetの検索で0件なら、見つからないとする", async () => {
    const answers = { [`${NUGET_SEARCH}nothing`]: { data: [] } };
    await expect(read("nuget:nothing", answers)).rejects.toThrow(/nuget:nothing/);
  });

  it("Docker Hubは、名前空間を省くとlibraryを読む", async () => {
    const answers = {
      "https://hub.docker.com/v2/repositories/library/nginx/": {
        pull_count: 1000,
        date_registered: TEN_MONTHS_AGO,
      },
    };
    await expect(read("docker:nginx", answers)).resolves.toEqual({
      downloads: 100,
      basis: "average",
    });
  });

  it("公開から1か月に満たなければ、1か月とする", async () => {
    const answers = {
      "https://hub.docker.com/v2/repositories/honojs/new/": {
        pull_count: 1000,
        date_registered: "2026-12-01T00:00:00Z",
      },
    };
    await expect(read("docker:honojs/new", answers)).resolves.toEqual({
      downloads: 1000,
      basis: "average",
    });
  });

  it("conda-forgeは、ファイルごとの数を足し、いちばん古い公開日を使う", async () => {
    const file = (upload_time: string, ndownloads: number) => ({
      upload_time: upload_time.replace("T", " ").replace("Z", "+00:00"),
      ndownloads,
    });
    const answers = {
      "https://api.anaconda.org/package/conda-forge/numpy": {
        files: [file("2026-11-01T00:00:00.000Z", 400), file(TEN_MONTHS_AGO, 600)],
      },
    };
    await expect(read("conda:numpy", answers)).resolves.toEqual({
      downloads: 100,
      basis: "average",
    });
  });
});

describe("エラー", () => {
  it.each([
    "npm",
    "jsr",
    "pypi",
    "crates",
    "packagist",
    "cran",
    "homebrew",
    "pub",
    "hex",
    "rubygems",
    "nuget",
    "docker",
    "conda",
  ])("%sに見つからないパッケージは、名前を表示する", async (registry) => {
    const name = `${registry}:${registry === "jsr" ? "@a/b" : "a/b"}`;
    const answers = {
      ...CRAN_READY,
      [`${CRAN}a/b`]: [{ downloads: 0 }],
      [`${NUGET_SEARCH}a%2Fb`]: { data: [] },
    };
    await expect(crawl([name], answers)).rejects.toThrow(
      new CommandError(`見つからないパッケージがあります: ${name}`),
    );
  });

  it("知らない管理ツールは、使える名前を示して、通信の前にエラーにする", async () => {
    const answers = { [`${NPM}hono`]: { downloads: 1 } };
    const { client, requests } = fakeRegistries(answers);
    const db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
    await expect(
      crawlDownloads({
        db,
        createClient: client,
        month: "2026-11",
        packages: ["npm:hono", "maven:guava"],
      }),
    ).rejects.toThrow(/maven:guava[^]*npm、jsr、pypi/);
    expect(requests).toEqual([]);
  });

  it.each([
    ["jsr", "@hono/hono", "2027-02-01"],
    ["crates", "serde", "2027-02-01"],
    ["pypi", "requests", "2027-05-05"],
  ])("%sは、月の全体を読めなければエラーにする", async (registry, name, today) => {
    await expect(crawl([`${registry}:${name}`], {}, { now: new Date(today) })).rejects.toThrow(
      `${registry}:${name}の2026-11の全体を読めません`,
    );
  });

  it.each(["npm", "jsr", "pypi", "crates", "packagist", "cran"])(
    "%sは、月が終わって1日たつまで、最後の日の数がそろわないため、エラーにする",
    async (registry) => {
      const now = new Date("2026-12-01T23:59:59Z");
      await expect(crawl([`${registry}:@scope/name`], {}, { now })).rejects.toThrow(
        /2026-11の最後の日の数は、まだそろっていないことがあります.*2026-12-02/,
      );
    },
  );

  it("直近の値と累計を読む管理ツールは、月が終わった日から読める", async () => {
    const answers = { "https://pub.dev/api/packages/http/score": { downloadCount30Days: 55 } };
    const now = new Date("2026-12-01T00:00:00Z");
    await expect(crawl(["pub:http"], answers, { now })).resolves.toMatchObject({
      rows: [{ downloads: 55 }],
    });
  });
});

describe("再開と読み直し", () => {
  const answers = (downloads: number) => ({ [`${NPM}hono`]: { downloads } });

  it("読み終えたパッケージと月は、読まない", async () => {
    const { db } = await crawl(["npm:hono"], answers(1));
    const { rows, requests } = await crawl(["npm:hono"], answers(2), { db });
    expect(requests).toEqual([]);
    expect(rows).toEqual([{ package: "npm:hono", month: "2026-11", downloads: 1, basis: "month" }]);
  });

  it("refreshBeforeより前に読んだものは、読み直して上書きする", async () => {
    const { db } = await crawl(["npm:hono"], answers(1));
    const { rows } = await crawl(["npm:hono"], answers(2), {
      db,
      refreshBefore: "2026-12-11T00:00:00.000Z",
    });
    expect(rows).toEqual([{ package: "npm:hono", month: "2026-11", downloads: 2, basis: "month" }]);
  });
});
