import type { Formula } from "./formula.ts";
import { goDirectCorrector } from "./go-direct.ts";
import type { GoUsage, Language, Overrides, PackageRecord } from "./types.ts";

/**
 * 対象の候補となるOSS。
 * topPackage、directDependents、dependentRepositories、starsは、直接利用数が最大のパッケージの値。
 */
export type Candidate = {
  language: Language;
  repository: string;
  topPackage: string;
  directDependents: number;
  dependentRepositories: number;
  stars: number;
};

/**
 * 除外したパッケージかOSS。
 * リポジトリ単位の除外では、packageはnullになる。
 */
export type Exclusion = {
  language: Language;
  repository: string;
  package: string | null;
  directDependents: number;
  reason: "low-usage" | "implausible-usage" | "missing-repository" | "override";
};

/** 文字列を、実行環境の言語設定によらない順で比べる。 */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 言語ごとに、直接利用数の多い順、同数は名前の順に並べる。 */
function compareUsage(
  a: { language: Language; directDependents: number },
  b: { language: Language; directDependents: number },
  aName: string,
  bName: string,
): number {
  return (
    compareText(a.language, b.language) || b.directDependents - a.directDependents || compareText(aName, bName)
  );
}

/** 言語とリポジトリの組を表すキーを作る。 */
function repositoryKey({ language, repository }: { language: Language; repository: string }): string {
  return `${language} ${repository}`;
}

/**
 * パッケージを補正し、水増しを除外して、リポジトリごとの候補にまとめる。
 * 直接利用数の下限と件数の上限は適用しない。
 * @see ../../../docs/specification/v0.2/main.ja.md 対象のOSSの選定
 * @see ./candidates.test.ts
 */
export function selectCandidates(
  packages: PackageRecord[],
  goUsage: GoUsage,
  formula: Formula,
  overrides: Overrides,
): { candidates: Candidate[]; excluded: Exclusion[]; unmapped: PackageRecord[] } {
  const { lowUsage, implausible } = formula.inflation;
  const included = new Set(overrides.includeRepositories.map(repositoryKey));
  const overridden = new Set(overrides.excludeRepositories.map(repositoryKey));
  const correctGo = goDirectCorrector(goUsage, formula.goCorrection.priorSamples);

  const candidates: Candidate[] = [];
  const excluded: Exclusion[] = [];
  const unmapped: PackageRecord[] = [];

  // --------------------------------------------------
  // Goの補正
  // --------------------------------------------------

  const sortedPackages = packages
    .map((record) =>
      record.language === "go"
        ? { ...record, directDependents: correctGo(record.directDependents, record.name) }
        : record,
    )
    .sort((a, b) => compareUsage(a, b, a.name, b.name));

  // --------------------------------------------------
  // パッケージごとの除外と、リポジトリへのまとめ
  // --------------------------------------------------

  // 直接利用数の多い順に処理するので、各リポジトリの最初のパッケージが最大になる。
  const repositories = new Map<string, Candidate>();
  for (const record of sortedPackages) {
    const { language, repository, name, directDependents, dependentRepositories, stars } = record;
    if (repository === null) {
      unmapped.push(record);
      continue;
    }

    const key = repositoryKey({ language, repository });
    if (!included.has(key)) {
      const exclude = (reason: Exclusion["reason"]) =>
        excluded.push({ language, repository, package: name, directDependents, reason });

      if (stars === null) {
        exclude("missing-repository");
        continue;
      }
      if (dependentRepositories < lowUsage.repositoriesBelow && stars < lowUsage.starsBelow) {
        exclude("low-usage");
        continue;
      }
    }

    if (!repositories.has(key)) {
      repositories.set(key, {
        language,
        repository,
        topPackage: name,
        directDependents,
        dependentRepositories,
        stars: stars ?? 0,
      });
    }
  }

  // --------------------------------------------------
  // リポジトリごとの除外
  // --------------------------------------------------

  for (const [key, candidate] of repositories) {
    const { language, repository, directDependents, dependentRepositories, stars } = candidate;
    const exclude = (reason: Exclusion["reason"]) =>
      excluded.push({ language, repository, package: null, directDependents, reason });

    if (overridden.has(key)) {
      exclude("override");
    } else if (
      !included.has(key) &&
      // 利用リポジトリ数の0は欠けを含むので、判定しない。
      dependentRepositories >= 1 &&
      dependentRepositories < implausible.repositoriesBelow &&
      stars < implausible.starsBelow &&
      directDependents > dependentRepositories * implausible.directPerRepositoryAbove
    ) {
      exclude("implausible-usage");
    } else {
      candidates.push(candidate);
    }
  }

  return {
    candidates: candidates.sort((a, b) => compareUsage(a, b, a.repository, b.repository)),
    excluded: excluded.sort((a, b) => compareUsage(a, b, a.repository, b.repository)),
    unmapped,
  };
}
