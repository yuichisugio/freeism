import type { Formula } from "./formula.ts";
import type { AccountVerdict, Overrides } from "./types.ts";

/**
 * 判定に使うGitHubのプロフィール。
 * nullは改名や削除で見つからないことを表す。
 * Organizationの説明文はbioに入れる。
 */
export type Profile = { id: number | null; name: string | null; bio: string | null } | null;

type Judgement = { verdict: AccountVerdict["verdict"]; reason: string };

/**
 * 名前が自動化風で、プロフィールの確認が必要かを返す。
 * @see ../../../docs/specification/v0.2/main.ja.md 自動化アカウントの除外
 * @see ./accounts.test.ts
 */
export function isSuspiciousName(login: string, formula: Formula): boolean {
  const { suffixes, prefixes, words, parts } = formula.accounts.suspicious;
  const name = login.toLowerCase();

  return (
    suffixes.some((suffix) => name.endsWith(suffix)) ||
    prefixes.some((prefix) => name.startsWith(prefix)) ||
    name.split(/[-_]/).some((word) => words.includes(word)) ||
    parts.some((part) => name.includes(part))
  );
}

// --------------------------------------------------
// プロフィールの判定
// --------------------------------------------------

/**
 * 文章に単語として含まれる語を返す。
 * 「Thébot」を「bot」と一致させないために、アクセント付きの文字も単語の一部とする。
 * 「botです」のような日本語との間は、語の境界とする。
 */
function findWord(text: string | null, words: string[]): string | undefined {
  const letter = "[\\p{Script=Latin}\\p{M}\\p{N}_]";

  return words.find((word) => new RegExp(`(?<!${letter})${word}(?!${letter})`, "iu").test(text ?? ""));
}

/**
 * 自動化風の名前のアカウントを判定する。
 * @see ../../../docs/specification/v0.2/main.ja.md 自動化アカウントの除外
 * @see ./accounts.test.ts
 */
export function judgeSuspicious(profile: Profile, formula: Formula): Judgement {
  if (!profile) return { verdict: "automation", reason: "プロフィールが見つからない" };
  if (!profile.name && !profile.bio) return { verdict: "automation", reason: "名前と自己紹介が空" };

  for (const [label, text] of [
    ["名前", profile.name],
    ["自己紹介", profile.bio],
  ] as const) {
    const word = findWord(text, formula.accounts.profileWords);
    if (word) return { verdict: "automation", reason: `${label}に『${word}』がある` };
  }

  return { verdict: "human", reason: "自動化を示す語がない" };
}

/**
 * 仮計算の上位のアカウントを、名前に関わらず自己紹介で判定する。
 * @see ../../../docs/specification/v0.2/main.ja.md 自動化アカウントの除外
 * @see ./accounts.test.ts
 */
export function judgeTop(profile: Profile, formula: Formula): Judgement {
  if (!profile) return { verdict: "human", reason: "プロフィールが見つからない" };

  const word = findWord(profile.bio, formula.accounts.topProfileWords);
  return word
    ? { verdict: "automation", reason: `自己紹介に『${word}』がある` }
    : { verdict: "human", reason: "自動化を示す語がない" };
}

// --------------------------------------------------
// 除外する名前
// --------------------------------------------------

/**
 * GitHub名が自動化アカウントかを返す関数を作る。
 * 上書き、除外する名前、取得済みの判定の順に優先する。
 * 返す関数は、自動化風の名前に判定がなければ例外を投げる。
 * @see ../../../docs/specification/v0.2/main.ja.md 自動化アカウントの除外
 * @see ./accounts.test.ts
 */
export function createAutomationFilter(
  verdicts: AccountVerdict[],
  overrides: Overrides,
  formula: Formula,
): (login: string) => boolean {
  const lowerLogins = (entries: { login: string }[]) =>
    new Set(entries.map(({ login }) => login.toLowerCase()));
  const humans = lowerLogins(overrides.human);
  const automations = lowerLogins(overrides.automation);
  const judged = new Map(verdicts.map(({ login, verdict }) => [login.toLowerCase(), verdict]));

  return (login) => {
    const name = login.toLowerCase();
    if (humans.has(name)) return false;
    if (automations.has(name) || name.includes(formula.accounts.excludedNamePart)) return true;

    const verdict = judged.get(name);
    if (verdict) return verdict === "automation";
    if (isSuspiciousName(name, formula)) throw new Error(`自動化アカウントの判定がありません：${login}`);
    return false;
  };
}
