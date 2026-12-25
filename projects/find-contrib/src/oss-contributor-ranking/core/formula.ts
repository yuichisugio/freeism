import type { Language } from "./types.ts";

/**
 * 計算式の版ごとの設定。
 * config/formulas/の各ファイルの形。
 */
export type Formula = {
  version: string;
  totalPoints: number;
  languages: { id: Language; label: string; registry: string; repositories: number }[];
  weights: { commit: number; pullRequest: number; issue: number };
  exponents: { directDependents: number; activity: number };
  selection: {
    maxPerLanguage: number;
    candidateRatio: number;
    minDirectDependents: number;
    alwaysCandidates: { language: Language; repository: string }[];
  };
  goCorrection: { priorSamples: number };
  inflation: {
    lowUsage: { repositoriesBelow: number; starsBelow: number };
    implausible: { repositoriesBelow: number; starsBelow: number; directPerRepositoryAbove: number };
  };
  splitCopies: { minAuthors: number; minContainment: number };
  accounts: {
    excludedNamePart: string;
    unassignedLogins: string[];
    suspicious: { suffixes: string[]; prefixes: string[]; words: string[]; parts: string[] };
    profileWords: string[];
    topProfileWords: string[];
    topProfileCount: number;
  };
};

/** 総額を、言語ごとのリポジトリ数の平方根に比例して配る。 */
export function languageBudgets(formula: Formula): Map<Language, number> {
  const weights = formula.languages.map(({ id, repositories }) => [id, Math.sqrt(repositories)] as const);
  const totalWeight = weights.reduce((sum, [, weight]) => sum + weight, 0);

  return new Map(weights.map(([id, weight]) => [id, (formula.totalPoints * weight) / totalWeight]));
}
