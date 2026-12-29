import type { Text } from "./locale.ts";

/** 計算方法のページの、OSS全体の貢献者の節。キーは見出しのidで、目次にも使う。 */
export const rankingSections = {
  budgets: { ja: "言語の配分", en: "Language budgets" },
  targets: { ja: "対象のOSS", en: "Projects included" },
  people: { ja: "貢献者の数え方", en: "How contributors are counted" },
  sources: { ja: "データ源", en: "Data sources" },
  weaknesses: { ja: "既知の弱点", en: "Known weaknesses" },
  lists: { ja: "除外と統合", en: "Exclusions and merges" },
  data: { ja: "データと再計算", en: "Data and recalculation" },
} satisfies Record<string, Text>;
