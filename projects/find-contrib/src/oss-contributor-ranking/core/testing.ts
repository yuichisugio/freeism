import f1 from "../config/formulas/f1.json";
import type { Formula } from "./formula.ts";
import type { Overrides } from "./types.ts";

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
