import f1 from "../config/formulas/f1.json";
import type { Formula } from "./formula.ts";
import type { Overrides, PackageRecord } from "./types.ts";

/** 上書きのない一覧。 */
export const noOverrides: Overrides = {
  automation: [],
  human: [],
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
