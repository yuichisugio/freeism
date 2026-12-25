/** 終了延長ルールの項目。延長する場合は3つすべてを持つ。 */
const EXTENSION_RULE_FIELDS = [
  "extensionThresholdSeconds",
  "extensionDurationSeconds",
  "maxExtensions",
] as const;

type ExtensionRuleField = (typeof EXTENSION_RULE_FIELDS)[number];

/** 終了延長ルール。延長しない場合は、3つとも`null`とする。 */
export type ExtensionRule = Record<ExtensionRuleField, number | null>;

/** 終了延長ルールの一部だけに値がある場合に、足りない項目を並べる。 */
export function findMissingExtensionFields(rule: ExtensionRule): ExtensionRuleField[] {
  const missing = EXTENSION_RULE_FIELDS.filter((field) => rule[field] === null);
  return missing.length === EXTENSION_RULE_FIELDS.length ? [] : missing;
}
