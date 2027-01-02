/**
 * ホストを、登録できる単位のドメインにまとめる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./suffixes.test.ts
 */
import { domainToASCII } from "node:url";

/**
 * Public Suffix Listの規則を読む。
 * 日本語などの規則は、ホストと比べられるようにPunycodeにする。
 */
export function parseSuffixes(text: string): Set<string> {
  const rules = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("//"))
    .map((line) => line.split(/\s/)[0]!);
  return new Set(
    rules.map((rule) =>
      // 「*」と「!」を残すため、ASCIIでない部分だけを変える。
      rule
        .split(".")
        .map((part) => (/^[\x20-\x7e]*$/.test(part) ? part : domainToASCII(part)))
        .join("."),
    ),
  );
}

/** ホストのうち、サフィックスにあたる部分の数を返す。 */
function suffixLength(parts: string[], rules: Set<string>): number {
  for (let index = 0; index < parts.length; index++) {
    const name = parts.slice(index).join(".");
    const parent = parts.slice(index + 1).join(".");
    if (rules.has(`!${name}`)) return parts.length - index - 1;
    if (rules.has(name) || (parent !== "" && rules.has(`*.${parent}`))) return parts.length - index;
  }
  return 1;
}

/**
 * www.example.co.jpをexample.co.jpにする。
 * ホストがサフィックスそのものなら、nullを返す。
 */
export function registrableDomain(host: string, rules: Set<string>): string | null {
  const parts = host.split(".");
  const length = suffixLength(parts, rules);
  return parts.length > length ? parts.slice(-length - 1).join(".") : null;
}
