import { compareText, type Candidate } from "./candidates.ts";
import type { Formula } from "./formula.ts";
import type { Language, Overrides, RepositoryActivity } from "./types.ts";

/** 統合した組。 */
export type Merge = {
  language: Language;
  repository: string;
  into: string;
  /**
   * 部品が本体に含まれる割合。
   * 上書きによる統合はnull。
   */
  containment: number | null;
};

/** 上限までの候補に貢献者データがないときのエラー。 */
export class MissingActivityError extends Error {
  readonly missing: Candidate[];

  constructor(missing: Candidate[]) {
    super(`貢献者データがありません：${missing.map(({ repository }) => repository).join(", ")}`);
    this.name = "MissingActivityError";
    this.missing = missing;
  }
}

/** 直接利用数の多い順、同数はリポジトリ名の順に並べる。 */
function compareRank(a: Candidate, b: Candidate): number {
  return b.directDependents - a.directDependents || compareText(a.repository, b.repository);
}

/**
 * 貢献者データを取得する候補を、言語の順、直接利用数の多い順に返す。
 * @see ../../../docs/specification/v0.2/main.ja.md 候補の取得
 * @see ./targets.test.ts
 */
export function candidatesToFetch(candidates: Candidate[], formula: Formula): Candidate[] {
  const { maxPerLanguage, candidateRatio, minDirectDependents, alwaysCandidates } = formula.selection;
  const limit = Math.floor(maxPerLanguage * candidateRatio);

  return formula.languages.flatMap(({ id }) => {
    const ranked = candidates.filter(({ language }) => language === id).sort(compareRank);
    const top = new Set(
      ranked.filter(({ directDependents }) => directDependents >= minDirectDependents).slice(0, limit),
    );

    return ranked.filter(
      (candidate) =>
        top.has(candidate) ||
        alwaysCandidates.some(
          ({ language, repository }) => language === id && repository === candidate.repository,
        ),
    );
  });
}

// --------------------------------------------------
// 分割コピーの統合
// --------------------------------------------------

/**
 * GitHub名のあるコミット作者ごとの件数を作る。
 * GitHub名は小文字にそろえる。
 */
function commitAuthors({ contributors }: RepositoryActivity, excludedNamePart: string): Map<string, number> {
  const authors = new Map<string, number>();
  for (const { login, commits } of contributors) {
    const name = login.toLowerCase();
    if (commits > 0 && !name.includes(excludedNamePart)) {
      authors.set(name, (authors.get(name) ?? 0) + commits);
    }
  }

  return authors;
}

/**
 * 1言語の中で、条件を満たす部品ごとに、まとめ先の本体と含まれる割合を求める。
 * @see ../../../docs/specification/v0.2/main.ja.md 分割コピーの統合
 */
function findSplitCopies(
  authorsByRepository: Map<string, Map<string, number>>,
  { minAuthors, minContainment }: Formula["splitCopies"],
): Map<string, { into: string; containment: number }> {
  const totals = new Map<string, number>();
  // 作者ごとに、参加しているリポジトリを引く索引。
  const repositoriesByAuthor = new Map<string, string[]>();
  for (const [repository, authors] of authorsByRepository) {
    let total = 0;
    for (const [author, commits] of authors) {
      total += commits;
      const repositories = repositoriesByAuthor.get(author);
      if (repositories) repositories.push(repository);
      else repositoriesByAuthor.set(author, [repository]);
    }
    totals.set(repository, total);
  }

  const splitCopies = new Map<string, { into: string; containment: number }>();
  for (const [part, authors] of authorsByRepository) {
    if (authors.size < minAuthors) continue;
    const partTotal = totals.get(part)!;

    // 共通の作者がいるリポジトリだけについて、共通の作者の数と件数を数える。
    const overlaps = new Map<string, { authors: number; commits: number }>();
    for (const [author, commits] of authors) {
      for (const whole of repositoriesByAuthor.get(author)!) {
        const overlap = overlaps.get(whole) ?? { authors: 0, commits: 0 };
        overlap.authors += 1;
        overlap.commits += Math.min(commits, authorsByRepository.get(whole)!.get(author)!);
        overlaps.set(whole, overlap);
      }
    }

    for (const [whole, overlap] of overlaps) {
      // 合計が多い側へだけまとめるので、循環しない。
      // 自分自身もここで外れる。
      if (totals.get(whole)! <= partTotal) continue;

      const containment = Math.min(overlap.authors / authors.size, overlap.commits / partTotal);
      if (containment >= minContainment && containment > (splitCopies.get(part)?.containment ?? 0)) {
        splitCopies.set(part, { into: whole, containment });
      }
    }
  }

  return splitCopies;
}

// --------------------------------------------------
// 対象の確定
// --------------------------------------------------

/**
 * 分割コピーを統合して、点を付ける対象を言語ごとに確定する。
 * unavailableは貢献者データが取れないOSS、partialは対象のうち片方の取得だけが404のOSS。
 * @throws {MissingActivityError} 取得の失敗ではないのに、貢献者データがない候補があるとき。
 * @see ../../../docs/specification/v0.2/main.ja.md 対象の確定
 * @see ./targets.test.ts
 */
export function selectTargets(
  candidates: Candidate[],
  activities: Map<string, RepositoryActivity>,
  formula: Formula,
  overrides: Overrides,
  failedRepositories: ReadonlySet<string>,
): { targets: Candidate[]; merged: Merge[]; unavailable: Candidate[]; partial: Candidate[] } {
  const fetched = candidatesToFetch(candidates, formula);
  const missing = fetched.filter(
    ({ repository }) => !activities.has(repository) && !failedRepositories.has(repository),
  );
  if (missing.length > 0) throw new MissingActivityError(missing);

  const targets: Candidate[] = [];
  const merged: Merge[] = [];
  const unavailable: Candidate[] = [];
  const partial: Candidate[] = [];

  for (const { id } of formula.languages) {
    const available = new Map<string, Candidate>();
    const authorsByRepository = new Map<string, Map<string, number>>();
    const group = fetched.filter(({ language }) => language === id);
    for (const candidate of group) {
      const activity = activities.get(candidate.repository);
      if (!activity || (activity.commitStatus === 404 && activity.issueStatus === 404)) {
        unavailable.push(candidate);
        continue;
      }
      available.set(candidate.repository, candidate);
      authorsByRepository.set(
        candidate.repository,
        commitAuthors(activity, formula.accounts.excludedNamePart),
      );
    }

    // --------------------------------------------------
    // 統合先の決定
    // --------------------------------------------------

    const splitCopies = new Map<string, { into: string; containment: number | null }>(
      findSplitCopies(authorsByRepository, formula.splitCopies),
    );
    for (const { language, repository } of overrides.separate) {
      if (language === id) splitCopies.delete(repository);
    }
    const merges = overrides.merge.filter(
      ({ language, into }) => language === id && group.some((candidate) => candidate.repository === into),
    );
    // 上書きの統合先は自動では他へまとめず、指定した向きを優先する。
    for (const { into } of merges) splitCopies.delete(into);
    for (const { repository, into } of merges) splitCopies.set(repository, { into, containment: null });

    // --------------------------------------------------
    // 本体へのまとめ
    // --------------------------------------------------

    const directDependents = new Map(group.map((c) => [c.repository, c.directDependents]));
    const parts = new Set<string>();
    for (const { repository } of group) {
      const splitCopy = splitCopies.get(repository);
      if (!splitCopy) continue;

      let into = splitCopy.into;
      while (splitCopies.has(into)) into = splitCopies.get(into)!.into;

      parts.add(repository);
      merged.push({ language: id, repository, into, containment: splitCopy.containment });
      directDependents.set(into, Math.max(directDependents.get(into)!, directDependents.get(repository)!));
    }

    // --------------------------------------------------
    // 下限と上限の適用
    // --------------------------------------------------

    const selected = [...available.values()]
      .filter(({ repository }) => !parts.has(repository))
      .map((candidate) => ({ ...candidate, directDependents: directDependents.get(candidate.repository)! }))
      .filter((candidate) => candidate.directDependents >= formula.selection.minDirectDependents)
      .sort(compareRank)
      .slice(0, formula.selection.maxPerLanguage);
    targets.push(...selected);
    partial.push(
      ...selected.filter(({ repository }) => {
        const { commitStatus, issueStatus } = activities.get(repository)!;
        return commitStatus === 404 || issueStatus === 404;
      }),
    );
  }

  return { targets, merged, unavailable, partial };
}
