import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { isSuspiciousName, judgeSuspicious, judgeTop } from "../core/accounts.ts";
import { selectCandidates } from "../core/candidates.ts";
import type { Formula } from "../core/formula.ts";
import { candidatesToFetch } from "../core/targets.ts";
import type { AccountVerdict, GoUsage, Language, Overrides, PackageRecord, RepositoryActivity } from "../core/types.ts";
import { createClient, type Client } from "../fetch/client.ts";
import { fetchActivity } from "../fetch/contributors.ts";
import { fetchProfiles, fetchStars } from "../fetch/github.ts";
import { GO_MODULE_COUNT, GO_SEED, sampleGoModules } from "../fetch/go-modules.ts";
import { applyRepositoryOverrides, fetchPackages } from "../fetch/packages.ts";
import { readJson, writeJson } from "../snapshot/files.ts";
import { writeSnapshot, type Snapshot } from "../snapshot/snapshot.ts";
import { calculate, limitFormula, readConfig, rootDirectory } from "./calculate.ts";
import { applyHiddenList, readHiddenList } from "./redact.ts";

/** 貢献者データを並行して取るリポジトリの数。 */
const ACTIVITY_WORKERS = 10;
/** 貢献者データの進み具合を出す間隔。 */
const PROGRESS_INTERVAL = 500;

// --------------------------------------------------
// 途中経過の保存
// --------------------------------------------------

/**
 * 保存済みの値を読み、なければ取得して保存する。
 * 途中で切れて読めないファイルは、取り直して置き換える。
 */
async function cached<T>(path: string, fetchValue: () => Promise<T>): Promise<T> {
  const saved = await readJson<T>(path).catch(() => undefined);
  if (saved !== undefined) return saved;

  const value = await fetchValue();
  await writeJson(path, value);
  return value;
}

// --------------------------------------------------
// 取得
// --------------------------------------------------

/**
 * 公開サービスから、計算の入力になるスナップショットを作る。
 * 途中経過をcacheDirectoryに保存し、同じ引数で再実行すると続きから取得する。
 * @see ../../../docs/specification/v0.2/main.ja.md 取得の決まり
 * @see ./fetch.test.ts
 */
export async function fetchSnapshot(
  options: {
    id: string;
    formula: Formula;
    overrides: Overrides;
    token: string;
    languages: Language[];
    limit?: number;
  },
  {
    client = createClient(),
    cacheDirectory = join(rootDirectory, "results/cache", options.id),
    log = console.error,
  }: { client?: Client; cacheDirectory?: string; log?: (line: string) => void } = {},
): Promise<Snapshot> {
  const { id, overrides, token, languages, limit } = options;
  const formula = limit ? limitFormula(options.formula, limit) : options.formula;
  const startedAt = new Date();
  /** 開始からの秒数を付けて、進み具合を出す。 */
  const report = (line: string) =>
    log(`[${Math.round((Date.now() - startedAt.getTime()) / 1000)}秒] ${line}`);

  await mkdir(join(cacheDirectory, "activities"), { recursive: true });

  // --------------------------------------------------
  // Goの標本
  // --------------------------------------------------

  let goModules: Snapshot["manifest"]["goModules"] = [];
  let goUsage: GoUsage = {};
  if (languages.includes("go")) {
    const sample = await cached(join(cacheDirectory, "go-sample.json"), () =>
      sampleGoModules(client, { seed: GO_SEED, until: startedAt, count: GO_MODULE_COUNT }),
    );
    goModules = sample.modules;
    goUsage = sample.usage;
    report(`Goの標本 ${goModules.length}件（go.modが配布されず外したもの ${sample.missing}件）`);
  }

  // --------------------------------------------------
  // パッケージ
  // --------------------------------------------------

  const { maxPerLanguage, candidateRatio, minDirectDependents, alwaysCandidates } = formula.selection;
  const candidateLimit = Math.floor(maxPerLanguage * candidateRatio);

  /** 次のページに、候補の上限に入るパッケージがありうるかを返す。 */
  function needsMore(packages: PackageRecord[], lastDirect: number): boolean {
    const { candidates } = selectCandidates(packages, goUsage, formula, overrides);
    const limitValue = candidates[candidateLimit - 1]?.directDependents ?? 0;
    return lastDirect >= Math.max(minDirectDependents, limitValue);
  }

  /** 1つの言語のパッケージを取る。 */
  async function fetchLanguage({ id: language, registry }: Formula["languages"][number]) {
    const repositoriesOf = (entries: { language: Language; repository: string }[]) =>
      entries.filter((entry) => entry.language === language).map(({ repository }) => repository);
    // 上書きで扱いが決まるリポジトリは、GitHubがスターを返さなくても進めるように、引かない。
    const overridden = new Set(
      repositoriesOf([...overrides.includeRepositories, ...overrides.excludeRepositories]),
    );

    const resolveStars = (repositories: string[]) =>
      fetchStars(client, token, repositories.filter((repository) => !overridden.has(repository)));

    const path = join(cacheDirectory, `packages-${language}-${formula.version}.json`);
    const found = await cached(path, () =>
      fetchPackages(client, language, registry, needsMore, resolveStars, repositoriesOf(alwaysCandidates)),
    );
    const mapped = await applyRepositoryOverrides(found, overrides.repositories, resolveStars);
    report(`パッケージ ${language} ${mapped.length}件`);
    return mapped;
  }

  // 1つの言語が失敗しても、ほかの言語は最後まで取って保存する。
  const results = await Promise.allSettled(
    formula.languages.filter(({ id: language }) => languages.includes(language)).map(fetchLanguage),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  const packages = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));

  // --------------------------------------------------
  // 貢献者データ
  // --------------------------------------------------

  const { candidates } = selectCandidates(packages, goUsage, formula, overrides);
  const repositories = [
    ...new Set(candidatesToFetch(candidates, formula).map(({ repository }) => repository)),
  ];
  const fetched = new Map<string, RepositoryActivity>();
  const failed = new Map<string, string>();
  let requested = 0;
  const reportActivities = () =>
    report(
      `貢献者データ ${fetched.size + failed.size}/${repositories.length}件` +
        `（通信したもの ${requested}件、失敗 ${failed.size}件）`,
    );

  // すべてのワーカーが同じ列から1件ずつ取り出す。
  const queue = repositories.values();
  const work = async () => {
    for (const repository of queue) {
      try {
        const path = join(cacheDirectory, "activities", `${encodeURIComponent(repository)}.json`);
        const activity = await cached(path, () => {
          requested++;
          return fetchActivity(client, repository);
        });
        fetched.set(repository, activity);
      } catch (error) {
        failed.set(repository, (error as Error).message);
      }
      if ((fetched.size + failed.size) % PROGRESS_INTERVAL === 0) reportActivities();
    }
  };
  await Promise.all(Array.from({ length: ACTIVITY_WORKERS }, work));
  reportActivities();

  const snapshot: Snapshot = {
    manifest: {
      id,
      goSeed: GO_SEED,
      goModules,
      // 届いた順によらず、同じ順に並べる。
      failures: repositories.flatMap((repository) => {
        const reason = failed.get(repository);
        return reason === undefined ? [] : [{ repository, reason }];
      }),
      // 一覧は、fetchCommandが保存の前に適用する。
      hiddenListApplied: false,
    },
    packages,
    activities: new Map(
      repositories.flatMap((repository) => {
        const activity = fetched.get(repository);
        return activity ? [[repository, activity] as const] : [];
      }),
    ),
    goUsage,
    accounts: [],
  };

  // --------------------------------------------------
  // 自動化アカウントの判定
  // --------------------------------------------------

  // 上書きにある人と判定済みの人の、小文字のGitHub名。
  const decided = new Set([...overrides.automation, ...overrides.human].map(({ login }) => login.toLowerCase()));

  /** まだ判定していないGitHub名を、大文字と小文字の違いを除いて返す。 */
  function undecided(logins: Iterable<string>): string[] {
    const names = new Map<string, string>();
    for (const login of logins) {
      const name = login.toLowerCase();
      if (!decided.has(name) && !names.has(name)) names.set(name, login);
    }
    return [...names.values()];
  }

  /** プロフィールを取得して判定し、結果だけを残す。 */
  async function judgeAll(logins: string[], judge: typeof judgeTop) {
    const profiles = await fetchProfiles(client, token, logins);
    for (const login of logins) {
      const profile = profiles.get(login)!;
      const verdict: AccountVerdict = { login, id: profile?.id ?? null, ...judge(profile, formula) };
      snapshot.accounts.push(verdict);
      decided.add(login.toLowerCase());
    }
  }

  const { excludedNamePart, topProfileCount } = formula.accounts;
  const suspicious = undecided(
    [...snapshot.activities.values()]
      .flatMap(({ contributors }) => contributors.map(({ login }) => login))
      .filter((login) => isSuspiciousName(login, formula) && !login.toLowerCase().includes(excludedNamePart)),
  );
  await judgeAll(suspicious, judgeSuspicious);
  report(`自動化風の名前の判定 ${suspicious.length}件`);

  // 除外で順位が繰り上がるので、上位に未確認の人がいなくなるまで繰り返す。
  for (;;) {
    const { people } = calculate(snapshot, formula, overrides);
    const unchecked = undecided(people.slice(0, topProfileCount).map(({ login }) => login));
    if (unchecked.length === 0) break;

    await judgeAll(unchecked, judgeTop);
    report(`上位の判定 ${unchecked.length}件`);
  }

  if (failed.size > 0) {
    report(
      `貢献者データを取得できなかったOSSが${failed.size}件あります。` +
        "同じコマンドをもう一度実行すると、失敗した分だけを取り直します",
    );
  }

  return snapshot;
}

// --------------------------------------------------
// コマンド
// --------------------------------------------------

/**
 * スナップショットを取得して、results/snapshots/へ書く。
 * languagesを省略すると、計算式にあるすべての言語を取得する。
 * listは非表示にする人の一覧のパスで、保存の前に適用する。
 * @see ../cli.ts
 */
export async function fetchCommand(
  options: {
    id: string;
    formula: string;
    languages?: string[];
    limit?: number;
    list?: string;
  },
  {
    snapshotsDirectory = join(rootDirectory, "results/snapshots"),
    log = console.error,
    ...services
  }: NonNullable<Parameters<typeof fetchSnapshot>[1]> & { snapshotsDirectory?: string } = {},
): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("環境変数GITHUB_TOKENに、GitHubのトークンを指定してください");

  const { formula, overrides } = await readConfig(options.formula);
  const known = formula.languages.map(({ id }) => id);
  const languages = options.languages ?? known;
  const unknown = languages.filter((language) => !known.includes(language as Language));
  if (unknown.length > 0) {
    throw new Error(`--languagesには次から指定してください：${known.join(",")}（不明：${unknown.join(",")}）`);
  }

  // 一覧の誤りは、時間のかかる取得の前に止める。
  const hidden = options.list ? await readHiddenList(options.list) : undefined;

  const snapshot = await fetchSnapshot(
    {
      id: options.id,
      formula,
      overrides,
      token,
      languages: languages as Language[],
      limit: options.limit,
    },
    { ...services, log },
  );
  const directory = join(snapshotsDirectory, options.id);
  await writeSnapshot(
    directory,
    hidden ? applyHiddenList(snapshot, hidden, formula, overrides, log) : snapshot,
  );
  console.log(directory);
}
