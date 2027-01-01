/**
 * パッケージの管理ツールごとの、1か月のダウンロード数の読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ダウンロード数」
 * @see ./crawl.test.ts
 */
import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { daysInMonths, nextMonth } from "../common/period.ts";

export type Downloads = {
  downloads: number;
  /** monthは指定した月の合計、recentは直近の値、averageは累計の1か月の平均。 */
  basis: "month" | "recent" | "average";
};

type Read = (request: {
  client: Client;
  name: string;
  month: string;
  now: Date;
}) => Promise<Downloads | undefined>;

const DAY_MS = 86_400_000;
/** 1か月の平均の日数。 */
const MONTH_DAYS = 365.25 / 12;

// --------------------------------------------------
// 共通の計算
// --------------------------------------------------

const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);

/** 日ごとの数。 */
type Day = { date: string; downloads: number };

/** monthの日の数の合計を返す。 */
const sumMonth = (days: Day[], month: string) =>
  sum(days.filter(({ date }) => date.startsWith(month)).map(({ downloads }) => downloads));

const monthTotal = (downloads: number): Downloads => ({ downloads, basis: "month" });

/** 累計を、最初に公開してからnowまでの月数（1か月未満は1か月）で割る。 */
function average(total: number, firstPublished: string, now: Date): Downloads {
  const months = (now.getTime() - Date.parse(firstPublished)) / (MONTH_DAYS * DAY_MS);
  return { downloads: Math.round(total / Math.max(months, 1)), basis: "average" };
}

// --------------------------------------------------
// 指定した月を読める管理ツール
// --------------------------------------------------

/**
 * 指定した月を読める管理ツールで、今日からさかのぼって読める日数。
 * 制限がなければnull。
 */
const READABLE_DAYS: Record<string, number | null> = {
  npm: null,
  jsr: 89,
  pypi: 180,
  crates: 89,
  packagist: null,
  cran: null,
};

/**
 * 指定した月を読める管理ツールで、monthの全体を読めなければ、エラーを投げる。
 * 前の日の数は、翌日に少しずつ公開され、公開の前は0件と区別できない。
 * 新しいパッケージは応答の始めの日が遅いため、応答ではなく今の日付で確かめる。
 */
export function requireWholeMonth(
  { registry, label }: { registry: string; label: string },
  month: string,
  now: Date,
): void {
  const days = READABLE_DAYS[registry];
  if (days === undefined) return;
  const ready = `${nextMonth(month)}-02`;
  if (now.toISOString() < ready) {
    throw new CommandError(
      `${label}の${month}の最後の日の数は、まだそろっていないことがあります。${ready}（UTC）以降に読んでください。`,
    );
  }
  if (days === null) return;
  const oldest = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  if (`${month}-01` < oldest) {
    throw new CommandError(
      `${label}の${month}の全体を読めません。この管理ツールで読めるのは、${oldest}以降だけです。`,
    );
  }
}

const npm: Read = async ({ client, name, month }) => {
  const days = daysInMonths(month, month);
  const found = await client.json<{ downloads: number }>(
    `https://api.npmjs.org/downloads/point/${days[0]}:${days.at(-1)}/${name}`,
  );
  return found && monthTotal(found.downloads);
};

const jsr: Read = async ({ client, name, month }) => {
  const [, scope, packageName] = /^@([^/]+)\/([^/]+)$/.exec(name) ?? [];
  if (!scope) return undefined;
  const found = await client.json<{ total: { timeBucket: string; count: number }[] }>(
    `https://api.jsr.io/scopes/${scope}/packages/${packageName}/downloads`,
  );
  const days = found?.total.map((row) => ({ date: row.timeBucket, downloads: row.count }));
  return days && monthTotal(sumMonth(days, month));
};

const pypi: Read = async ({ client, name, month }) => {
  // 大文字を含む名前には404を返す。
  const found = await client.json<{ data: Day[] }>(
    `https://pypistats.org/api/packages/${name.toLowerCase()}/overall?mirrors=false`,
  );
  return found && monthTotal(sumMonth(found.data, month));
};

const crates: Read = async ({ client, name, month }) => {
  const found = await client.json<{
    version_downloads: Day[];
    meta: { extra_downloads: Day[] };
  }>(`https://crates.io/api/v1/crates/${name}/downloads`);
  // version_downloadsは多く使われる版だけで、残りの版はextra_downloadsにまとまる。
  return (
    found &&
    monthTotal(sumMonth([...found.version_downloads, ...found.meta.extra_downloads], month))
  );
};

const packagist: Read = async ({ client, name, month }) => {
  const days = daysInMonths(month, month);
  // average=dailyは、日ごとの数をそのまま返す。
  const found = await client.json<{ values: Record<string, number[]> }>(
    `https://packagist.org/packages/${name}/stats/all.json?average=daily&from=${days[0]}&to=${days.at(-1)}`,
  );
  return found && monthTotal(sum(Object.values(found.values).flat()));
};

const cran: Read = async ({ client, name, month }) => {
  const api = "https://cranlogs.r-pkg.org/downloads/total";
  const days = daysInMonths(month, month);
  const [first, last] = [days[0]!, days.at(-1)!];
  // まだ公開していない日を除いた合計を返すため、公開済みの最後の日を先に確かめる。
  const latest = (await client.json<{ end: string }[]>(`${api}/last-day`))![0]!.end;
  if (latest < last) {
    throw new CommandError(
      `CRANの${month}は、${latest}までしか公開されていません。翌日以降に読んでください。`,
    );
  }
  const found = await client.json<{ downloads: number }[]>(`${api}/${first}:${last}/${name}`);
  // 名前に使えない文字があると404を返す。
  if (!found) return undefined;
  const downloads = found[0]!.downloads;
  // ない名前にも0件を返すため、0件ならパッケージの一覧で確かめる。
  if (downloads === 0 && !(await client.json(`https://crandb.r-pkg.org/${name}`))) {
    return undefined;
  }
  return monthTotal(downloads);
};

// --------------------------------------------------
// 直近の値を読む管理ツール
// --------------------------------------------------

const recent = (downloads: number): Downloads => ({ downloads, basis: "recent" });

const homebrew: Read = async ({ client, name }) => {
  const path = name.startsWith("cask/") ? name : `formula/${name}`;
  const found = await client.json<{
    analytics: { install: { "30d": Record<string, number> } };
  }>(`https://formulae.brew.sh/api/${path}.json`);
  // "jq --HEAD"のような、オプション付きの行も足す。
  return found && recent(sum(Object.values(found.analytics.install["30d"])));
};

const pub: Read = async ({ client, name }) => {
  // 公開したばかりのパッケージには、nullを返す。
  const found = await client.json<{ downloadCount30Days: number | null }>(
    `https://pub.dev/api/packages/${name}/score`,
  );
  return found && recent(found.downloadCount30Days ?? 0);
};

const hex: Read = async ({ client, name }) => {
  const found = await client.json<{ downloads: { recent?: number } }>(
    `https://hex.pm/api/packages/${name}`,
  );
  // recentは90日分で、1件もなければ項目がない。
  return found && recent(Math.round((found.downloads.recent ?? 0) / 3));
};

// --------------------------------------------------
// 累計を読む管理ツール
// --------------------------------------------------

const rubygems: Read = async ({ client, name, now }) => {
  const api = "https://rubygems.org/api/v1";
  const found = await client.json<{ downloads: number }>(`${api}/gems/${name}.json`);
  if (!found) return undefined;
  const versions = await client.json<{ created_at: string }[]>(`${api}/versions/${name}.json`);
  const first = versions!.map((version) => version.created_at).toSorted()[0]!;
  return average(found.downloads, first, now);
};

type Registration = {
  "@id": string;
  /** 版が多いパッケージでは、ないことがある。 */
  items?: { catalogEntry: { published: string } }[];
};

/**
 * NuGetの版の一覧を古い版から読み、最初の公開日を返す。
 * 公開を取り下げた版の日付は1900年になるため、除く。
 */
async function nugetFirstPublished(client: Client, name: string): Promise<string> {
  const index = await client.json<{ items: Registration[] }>(
    `https://api.nuget.org/v3/registration5-gz-semver2/${encodeURIComponent(name.toLowerCase())}/index.json`,
  );
  for (const page of index!.items) {
    const { items } = page.items ? page : (await client.json<Registration>(page["@id"]))!;
    const dates = items!
      .map(({ catalogEntry }) => catalogEntry.published)
      .filter((published) => !published.startsWith("1900"));
    if (dates.length > 0) return dates.toSorted()[0]!;
  }
  throw new CommandError(`公開している版がありません: nuget:${name}`);
}

const nuget: Read = async ({ client, name, now }) => {
  // prereleaseとsemVerLevelを付けないと、その版しかないパッケージが出ない。
  const found = await client.json<{ data: { totalDownloads: number }[] }>(
    `https://azuresearch-usnc.nuget.org/query?prerelease=true&semVerLevel=2.0.0&q=packageid:${encodeURIComponent(name)}`,
  );
  const total = found?.data[0]?.totalDownloads;
  if (total === undefined) return undefined;
  return average(total, await nugetFirstPublished(client, name), now);
};

const docker: Read = async ({ client, name, now }) => {
  // 公式のイメージは、名前空間がlibrary。
  const repository = name.includes("/") ? name : `library/${name}`;
  const found = await client.json<{ pull_count: number; date_registered: string }>(
    `https://hub.docker.com/v2/repositories/${repository}/`,
  );
  return found && average(found.pull_count, found.date_registered, now);
};

const conda: Read = async ({ client, name, now }) => {
  const found = await client.json<{ files: { ndownloads: number; upload_time: string }[] }>(
    `https://api.anaconda.org/package/conda-forge/${name}`,
  );
  if (!found) return undefined;
  const first = found.files.map((file) => file.upload_time).toSorted()[0]!;
  return average(sum(found.files.map((file) => file.ndownloads)), first, now);
};

/** 対象のファイルに書く管理ツールの名前と、読み方。 */
export const REGISTRIES: Record<string, Read> = {
  npm,
  jsr,
  pypi,
  crates,
  packagist,
  cran,
  homebrew,
  pub,
  hex,
  rubygems,
  nuget,
  docker,
  conda,
};
