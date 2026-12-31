/**
 * Open Collectiveのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { type Coverage, type Period, periodArguments } from "../common/period.ts";
import type { Target } from "../common/target.ts";
import { monthlyCoverage, namedCoverage } from "../common/units.ts";
import { HOST } from "./api.ts";

export const ORIGIN = "https://opencollective.com";
/** 最初の寄付がある月。 */
export const FIRST_MONTH = "2015-12";

// --------------------------------------------------
// 取得の単位
// --------------------------------------------------

/** 対象のファイルに書いた寄付先の名前を、小文字で返す。 */
export const recipientNames = (target: Target | null | undefined): string[] => [
  ...new Set(target?.openCollective.map((slug) => slug.toLowerCase())),
];

/** 寄付を月ごとに読む単位の種類を返す。 */
export const donationKind = (slug?: string) => (slug === undefined ? "month" : `month/${slug}`);

/** 管理者を読む単位を返す。 */
export const adminUnits = (names: string[]) =>
  names.length > 0 ? { kind: "recipient", names } : { kind: "host", names: [HOST] };

/** 期間と対象の評価に要るデータを、取得するコマンドを返す。 */
export function fetchCommand(period: Period, target: Target | null): string {
  const targetOption = recipientNames(target).length > 0 ? " --target {対象のファイル}" : "";
  return `node src/infra/open-collective/fetch.ts ${periodArguments(period)}${targetOption}`;
}

/** 寄付の取得が終わっている期間を返す。 */
export function donationCoverage(db: DatabaseSync, target: Target | null): Coverage {
  const names = recipientNames(target);
  const coverages = (names.length > 0 ? names : [undefined]).map((slug) =>
    monthlyCoverage(db, donationKind(slug), FIRST_MONTH),
  );
  const ends = coverages.flatMap(({ all }) => all?.to ?? []);
  return {
    all:
      ends.length === coverages.length
        ? { from: FIRST_MONTH, to: ends.toSorted().at(-1)! }
        : undefined,
    missing: (from, to) =>
      [...new Set(coverages.flatMap(({ missing }) => missing(from, to)))].toSorted(),
  };
}

/** 管理者の取得が終わっている期間を返す。 */
export function adminCoverage(db: DatabaseSync, target: Target | null): Coverage {
  const { kind, names } = adminUnits(recipientNames(target));
  return namedCoverage(db, kind, names);
}

// --------------------------------------------------
// 対象の寄付先
// --------------------------------------------------

/**
 * GitHubのURLから、{owner}か{owner}/{repo}を小文字で取り出す。
 * リポジトリの下のページのURLも、そのリポジトリとみなす。
 */
function githubPath(url: string | null): string | undefined {
  const pattern = /^https?:\/\/(?:www\.)?github\.com\/([^/?#]+(?:\/[^/?#]+)?)/i;
  return pattern
    .exec(url ?? "")?.[1]
    ?.replace(/\.git$/i, "")
    .toLowerCase();
}

/**
 * 登録されたURLが、対象のリポジトリのものである寄付先のIDを返す。
 * URLは寄付先が自分で登録するため、数える寄付先を表示して、確かめられるようにする。
 * 所有者のURLだけの寄付先は、ほかのOSSのものかもしれないため、数えずに名前を表示する。
 */
function findByRepository(db: DatabaseSync, target: Target): string[] {
  const repositories = new Set(target.repositories.map((name) => name.toLowerCase()));
  const owners = new Set([...repositories].map((name) => name.split("/")[0]!));

  const found: { id: string; slug: string }[] = [];
  const sameOwner: string[] = [];
  const rows = db.prepare("SELECT id, slug, repository_url AS url FROM recipients ORDER BY slug");
  for (const { id, slug, url } of rows.all() as {
    id: string;
    slug: string;
    url: string | null;
  }[]) {
    const path = githubPath(url);
    if (path && repositories.has(path)) found.push({ id, slug });
    else if (path && owners.has(path)) sameOwner.push(slug);
  }

  if (sameOwner.length > 0) {
    console.log(
      "リポジトリの所有者のURLだけを登録している寄付先があります。" +
        "このOSSの寄付先なら、対象のファイルのopenCollectiveに書いて、取得からやり直してください: " +
        sameOwner.join("、"),
    );
  }
  if (found.length === 0) console.log("対象のOSSの寄付先が、見つかりませんでした。");
  else {
    console.log(
      `登録されたリポジトリのURLで見つけた寄付先: ${found.map(({ slug }) => `${ORIGIN}/${slug}`).join("、")}`,
    );
  }
  return found.map(({ id }) => id);
}

/**
 * 数える寄付先を、SQLに渡す値で返す。
 * idsは、寄付先のIDのJSON。すべてなら、nullにする。
 * hostは、預かり先の名前。問わなければ、nullにする。
 */
export function recipientScope(
  db: DatabaseSync,
  target: Target | null,
): { ids: string | null; host: string | null } {
  if (!target) return { ids: null, host: HOST };
  const names = recipientNames(target);
  if (names.length === 0) return { ids: JSON.stringify(findByRepository(db, target)), host: HOST };
  const rows = db
    .prepare("SELECT id FROM recipients WHERE slug IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify(names));
  return { ids: JSON.stringify(rows.map(({ id }) => id)), host: null };
}
