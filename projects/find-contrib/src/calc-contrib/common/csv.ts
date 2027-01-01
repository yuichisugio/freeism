/**
 * ranking.csvと、Pointsに登録するCSVを作る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」「Pointsに登録するCSV」
 * @see ./csv.test.ts
 */
import { quote, quoteIfNeeded, textField } from "../../infra/common/csv.ts";
import { accountKey, type Contribution } from "./contribution.ts";
import type { RankedPerson } from "./ranking.ts";
import { trimError } from "./score.ts";

// --------------------------------------------------
// ranking.csv
// --------------------------------------------------

/**
 * 点を、小数第1位まで表示する。
 * 0に丸めたマイナスの点には、符号を付けない。
 */
const pointsField = (points: number) => points.toFixed(1).replace(/^-0\.0$/, "0.0");

/** 1人1行のCSVにする。 */
export function rankingCsv(people: RankedPerson[], kinds: string[]): string {
  const header = [
    "rank",
    "name",
    "points",
    ...kinds.flatMap((kind) => [`${kind}_points`, `${kind}_count`]),
    "url",
  ];
  const rows = people.map((person) => [
    person.rank,
    textField(person.name),
    pointsField(person.points),
    ...kinds.flatMap((kind) => {
      const total = person.kinds.get(kind) ?? { points: 0, count: 0 };
      return [pointsField(total.points), total.count];
    }),
    quoteIfNeeded(person.url),
  ]);
  return [header, ...rows].map((row) => `${row.join(",")}\n`).join("");
}

// --------------------------------------------------
// Pointsに登録するCSV
// --------------------------------------------------

/** 1つのファイルに入れる行の上限。 */
const POINTS_ROW_LIMIT = 1000;

const POINTS_HEADER = [
  "recipientProfileUrl",
  "recipientAccountsOrigin",
  "recipientAccountsUserId",
  "recipientProvider",
  "recipientProviderAccountId",
  "recipientProviderUsername",
  "evaluationCriterionId",
  "amount",
  "evaluationAt",
  "memo",
];

/** マイナスの点も、0からの遠さで四捨五入して整数にする。 */
const wholeAmount = (points: number) => Math.sign(points) * Math.round(Math.abs(points));

/** 列を囲んで、コンマでつなぐ。 */
const quoteAll = (values: string[]) => values.map(quote).join(",");

/** Accountsが、ZennとQiitaのプロフィールのURLから読み取れるユーザー名の形。 */
const READABLE_USERNAME = /^\w[\w.-]*$/;

/**
 * 受取人を指定する、先頭の6列を、つないで返す。
 * URLは末尾の「/」や大文字だけの違いでも一致しないため、できるだけIDかユーザー名で指定する。
 */
function recipientColumns({ service, user, userId, userUrl }: Contribution): string {
  if (service === "github") return quoteAll(["", "", "", "github", userId ?? "", ""]);
  if (service === "stack-overflow") {
    return quoteAll(["", "", "", "stackoverflow", "", userId ?? ""]);
  }
  if ((service === "zenn" || service === "qiita") && READABLE_USERNAME.test(user)) {
    return quoteAll(["", "", "", service, "", user]);
  }
  return quoteAll([userUrl, "", "", "", "", ""]);
}

/**
 * アカウント、月、targetの組ごとに1行にし、1,000行ごとに分けたCSVを順に返す。
 * 四捨五入して0になる行は出さない。
 * folderは、memoの先頭に書く名前。
 */
export function* pointsCsvs(
  contributions: Iterable<Contribution>,
  { folder, criterionId = "" }: { folder: string; criterionId?: string },
): Generator<string> {
  // 組は1,000万を超えることがあるため、行に要るものだけを持つ。
  const groups = new Map<
    string,
    { recipient: string; month: string; target: string | null; points: number }
  >();
  for (const contribution of contributions) {
    const month = contribution.date.slice(0, 7);
    const key = JSON.stringify([accountKey(contribution), month, contribution.target]);
    const group = groups.get(key);
    if (group) group.points += contribution.points;
    else {
      const { target, points } = contribution;
      groups.set(key, { recipient: recipientColumns(contribution), month, target, points });
    }
  }

  const header = `${quoteAll(POINTS_HEADER)}\n`;
  let lines: string[] = [];
  for (const { recipient, month, target, points } of groups.values()) {
    const amount = wholeAmount(trimError(points));
    if (amount === 0) continue;
    const memo = [folder, target].filter(Boolean).join(" ");
    lines.push(`${recipient},${quote(criterionId)},${amount},${quoteAll([month, memo])}\n`);
    if (lines.length < POINTS_ROW_LIMIT) continue;
    yield header + lines.join("");
    lines = [];
  }
  if (lines.length > 0) yield header + lines.join("");
}
