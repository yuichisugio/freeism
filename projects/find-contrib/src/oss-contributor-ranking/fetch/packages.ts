import { resolveRepository } from "../core/repository-name.ts";
import type { Language, PackageRecord } from "../core/types.ts";
import { requireBody, type Client } from "./client.ts";

/** Rubyで、利用リポジトリ数の多い順の取得を続ける最小の値。 */
const MIN_DEPENDENT_REPOSITORIES = 100;

type Sort = "dependent_packages_count" | "dependent_repos_count";

/** 使う項目だけの、packages.ecosyste.msの応答。 */
type RawPackage = {
  name: string;
  repository_url: string | null;
  dependent_packages_count: number | null;
  dependent_repos_count: number | null;
  repo_metadata: { full_name?: string | null; stargazers_count?: number | null } | null;
};

/**
 * 1つの言語のパッケージを、直接利用数の多い順に取得する。
 * needsMoreには、取得済みのパッケージと、最後のパッケージの直接利用数を渡す。
 * resolveStarsには、スター数の欠けたリポジトリをページごとに渡す。
 * requiredRepositoriesのうちページに現れないものは、同じ名前のパッケージを1件ずつ取る。
 * @see ../../../docs/specification/v0.2/main.ja.md 候補の取得
 * @see ./packages.test.ts
 */
export async function fetchPackages(
  client: Client,
  language: Language,
  registry: string,
  needsMore: (packages: PackageRecord[], lastDirect: number) => boolean,
  resolveStars: (repositories: string[]) => Promise<Map<string, number | null>>,
  requiredRepositories: string[] = [],
): Promise<PackageRecord[]> {
  const registryUrl = `https://packages.ecosyste.ms/api/v1/registries/${registry}/packages`;
  // 並び順やページの間で重なるパッケージを、名前で1件にする。
  const packages = new Map<string, PackageRecord>();

  /** 応答を記録に直し、スター数の欠けを補って加える。 */
  async function add(rawPackages: RawPackage[]) {
    const records = rawPackages.map((raw) => toRecord(raw, language));
    const missing = records.flatMap(({ repository, stars }) =>
      repository !== null && stars === null ? [repository] : [],
    );
    const stars = await resolveStars([...new Set(missing)]);

    for (const record of records) {
      const resolved = record.repository === null ? undefined : stars.get(record.repository);
      packages.set(record.name, { ...record, stars: record.stars ?? resolved ?? null });
    }
  }

  /** 空のページが来るか、continuesがfalseを返すまで、指定した順にページを取る。 */
  async function addPages(sort: Sort, continues: (last: RawPackage) => boolean) {
    for (let page = 1; ; page++) {
      const url = `${registryUrl}?sort=${sort}&order=desc&per_page=100&page=${page}`;
      const rawPackages = requireBody(url, await client.json<RawPackage[]>(url));
      await add(rawPackages);

      const last = rawPackages.at(-1);
      if (!last || !continues(last)) return;
    }
  }

  // Rubyは水増しが直接利用数の上位を埋めるので、先に利用リポジトリ数の順で正規のOSSを集める。
  if (language === "ruby") {
    await addPages(
      "dependent_repos_count",
      (last) => (last.dependent_repos_count ?? 0) >= MIN_DEPENDENT_REPOSITORIES,
    );
  }
  await addPages("dependent_packages_count", (last) =>
    needsMore([...packages.values()], last.dependent_packages_count ?? 0),
  );

  const found = new Set([...packages.values()].map(({ repository }) => repository));
  for (const name of requiredRepositories.filter((repository) => !found.has(repository))) {
    const url = `${registryUrl}/${encodeURIComponent(name)}`;
    await add([requireBody(url, await client.json<RawPackage>(url))]);
  }

  return [...packages.values()];
}

/** 応答から、使う項目だけを取り出す。 */
function toRecord(raw: RawPackage, language: Language): PackageRecord {
  const fullName = raw.repo_metadata?.full_name ?? null;
  const repository = resolveRepository({ name: raw.name, repositoryUrl: raw.repository_url, fullName });
  // repo_metadataが別のリポジトリのものなら、そのスター数は使わない。
  const describesRepository = repository !== null && fullName?.toLowerCase() === repository;

  return {
    language,
    name: raw.name,
    repository,
    directDependents: raw.dependent_packages_count ?? 0,
    dependentRepositories: raw.dependent_repos_count ?? 0,
    stars: describesRepository ? (raw.repo_metadata?.stargazers_count ?? null) : null,
  };
}
