import f1 from "../config/formulas/f1.json";
import type { Candidate } from "./candidates.ts";
import type { Formula } from "./formula.ts";
import type { Overrides, PackageRecord, RepositoryActivity } from "./types.ts";

/** 上書きのない一覧。 */
export const noOverrides: Overrides = {
  automation: [],
  human: [],
  repositories: [],
  excludeRepositories: [],
  includeRepositories: [],
  merge: [],
  separate: [],
};

/** 公開している計算式の版f1。 */
export const formula = f1 as Formula;

/** 除外条件に当てはまらないパッケージを作り、指定した値で上書きする。 */
export function pkg(values: Partial<PackageRecord> = {}): PackageRecord {
  return {
    language: "rust",
    name: "pkg",
    repository: "owner/pkg",
    directDependents: 500,
    dependentRepositories: 500,
    stars: 500,
    ...values,
  };
}

/** PHPの候補を作る。 */
export function candidate(repository: string, directDependents: number): Candidate {
  return {
    language: "php",
    repository,
    topPackage: repository,
    directDependents,
    dependentRepositories: 500,
    stars: 500,
  };
}

/** コミットだけを持つ貢献者データを作る。 */
export function activity(repository: string, commitsByLogin: Record<string, number>): RepositoryActivity {
  return {
    repository,
    commitStatus: 200,
    issueStatus: 200,
    commitsSyncedAt: null,
    issuesSyncedAt: null,
    contributors: Object.entries(commitsByLogin).map(([login, commits]) => ({
      login,
      commits,
      pullRequests: 0,
      issues: 0,
    })),
    anonymousCommits: 0,
    automatedCommits: 0,
    hidden: { commits: 0, pullRequests: 0, issues: 0 },
  };
}
