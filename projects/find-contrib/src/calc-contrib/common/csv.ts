/**
 * ranking.csvと、Pointsに登録するCSVを作る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」「Pointsに登録するCSV」
 * @see ./csv.test.ts
 */
import { accountKey, type Contribution } from "./contribution.ts";
import type { RankedPerson } from "./ranking.ts";
import { trimError } from "./score.ts";

/** 値を二重引用符で囲む。 */
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

// --------------------------------------------------
// ranking.csv
// --------------------------------------------------

/** 区切りの文字や改行のある値だけを囲む。 */
const field = (value: string) => (/[",\r\n]/.test(value) ? quote(value) : value);

/**
 * 表計算ソフトが計算式として読む名前は、先頭に「'」を付ける。
 * 名前は、他人が自由に付けられるため。
 */
const asText = (name: string) => (/^[=+\-@\t\r\n]/.test(name) ? `'${name}` : name);

/** 他人が付けた名前を、CSVの1つの値にする。 */
export const textField = (name: string) => field(asText(name));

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
    field(person.url),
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

/** 数はそのまま、文字列は囲んで、1行にする。 */
const pointsLine = (values: (string | number)[]) =>
  `${values.map((value) => (typeof value === "number" ? value : quote(value))).join(",")}\n`;

/** Accountsが、ZennとQiitaのプロフィールのURLから読み取れるユーザー名の形。 */
const READABLE_USERNAME = /^\w[\w.-]*$/;

/**
 * 受取人を指定する、先頭の6列を返す。
 * URLは末尾の「/」や大文字だけの違いでも一致しないため、できるだけIDかユーザー名で指定する。
 */
function recipientColumns({ service, user, userId, userUrl }: Contribution): string[] {
  if (service === "github") return ["", "", "", "github", userId ?? "", ""];
  if (service === "stack-overflow") return ["", "", "", "stackoverflow", "", userId ?? ""];
  if ((service === "zenn" || service === "qiita") && READABLE_USERNAME.test(user)) {
    return ["", "", "", service, "", user];
  }
  return [userUrl, "", "", "", "", ""];
}

/**
 * アカウント、月、targetの組ごとに1行にし、1,000行ごとに分けたCSVを返す。
 * 四捨五入して0になる行は出さない。
 * folderは、memoの先頭に書く名前。
 */
export function pointsCsvs(
  contributions: Iterable<Contribution>,
  { folder, criterionId = "" }: { folder: string; criterionId?: string },
): string[] {
  const groups = new Map<string, { first: Contribution; points: number }>();
  for (const contribution of contributions) {
    const month = contribution.date.slice(0, 7);
    const key = JSON.stringify([accountKey(contribution), month, contribution.target]);
    const group = groups.get(key);
    if (group) group.points += contribution.points;
    else groups.set(key, { first: contribution, points: contribution.points });
  }

  const lines: string[] = [];
  for (const { first, points } of groups.values()) {
    const amount = wholeAmount(trimError(points));
    if (amount === 0) continue;
    const memo = [folder, first.target].filter(Boolean).join(" ");
    lines.push(
      pointsLine([...recipientColumns(first), criterionId, amount, first.date.slice(0, 7), memo]),
    );
  }

  const csvs: string[] = [];
  for (let start = 0; start < lines.length; start += POINTS_ROW_LIMIT) {
    csvs.push(pointsLine(POINTS_HEADER) + lines.slice(start, start + POINTS_ROW_LIMIT).join(""));
  }
  return csvs;
}
