/**
 * 作業の種類ごとの、量の入力欄と点の計算。
 * 重みは各スクリプトの設定から読み、式はスクリプトと同じものを実装する。
 * ページ（ビルド時）と、ブラウザの両方で使う。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md スクリプトのページ
 * @see ../script-points.test.ts
 */
import articleConfig from "../../../src/article-writer-contrib/config.json" with { type: "json" };
import ratingConfig from "../../../src/dependencies-oss-contrib/config.json" with { type: "json" };
import activityWeights from "../../../src/github-developer-contrib/weighting.json" with { type: "json" };
import usageConfig from "../../../src/github-oss-contrib/config.json" with { type: "json" };
import formula from "../../../src/oss-contributor-ranking/config/formulas/f1.json" with { type: "json" };
import { formatNumber, roundPoints } from "./format.ts";
import { speaker, type Locale, type Text } from "./locale.ts";

export { activityWeights, articleConfig, formula, usageConfig };

// --------------------------------------------------
// 型
// --------------------------------------------------

/** 量。キーは入力欄の名前。 */
export type Values = Record<string, number | string>;

/** 量の入力欄。数はバーと数字で、選択肢はボタンで選ぶ。 */
export type Input =
  | { key: string; label: string; unit: string; limit: number }
  | { key: string; label: string; options: Record<string, string> };

/**
 * 計算の1行。
 * seenは元の量、workは計算、signは前の行までの値との計算の記号。
 */
export type Row = { label: string; seen: string; work: string; value: number; sign: "" | "×" | "÷" | "+" };

/** 作業の種類。 */
export type Kind = {
  /** したこと。 */
  did: string;
  inputs: Input[];
  rows: (values: Values) => Row[];
  /** 点を整数にする。 */
  whole?: boolean;
};

// --------------------------------------------------
// 計算の部品
// --------------------------------------------------

/** 計算の行を作る。最初の行の記号は、measureが除く。 */
const row = (label: string, seen: string, work: string, value: number, sign: Row["sign"] = "×"): Row => ({
  label,
  seen,
  work,
  value,
  sign,
});

/** 日数に応じて下がる重み。 */
type Decline = { max_period: number; weight: number; minus_unit: number; lower_limit: number };

/** 作られた日か、その日のうちに応えたときの、最も高い値。 */
export const highest = ({ max_period, weight }: Pick<Decline, "max_period" | "weight">) =>
  max_period * weight;

/** 評価の項目の名前。キーは設定ファイルのもの。 */
export const criteria: Record<string, Text> = {
  timeResources: { ja: "時間", en: "Time" },
  financialResources: { ja: "費用", en: "Cost" },
  humanResources: { ja: "人手", en: "People" },
  security: { ja: "安全性", en: "Security" },
  backwardCompatibility: { ja: "後方互換性", en: "Backward compatibility" },
  documentation: { ja: "文書", en: "Documentation" },
  performance: { ja: "性能", en: "Performance" },
  scalability: { ja: "拡張性", en: "Scalability" },
  governance: { ja: "運営体制", en: "Governance" },
  license: { ja: "ライセンス", en: "License" },
  easeOfImplementation: { ja: "導入しやすさ", en: "Ease of implementation" },
  easeOfIntegration: { ja: "組み込みやすさ", en: "Ease of integration" },
  easeOfMaintenance: { ja: "保守しやすさ", en: "Ease of maintenance" },
  easeOfTesting: { ja: "テストしやすさ", en: "Ease of testing" },
  easeOfMonitoring: { ja: "監視しやすさ", en: "Ease of monitoring" },
  easeOfBackup: { ja: "バックアップしやすさ", en: "Ease of backup" },
  easeOfRecovery: { ja: "復旧しやすさ", en: "Ease of recovery" },
};
/** 計算に使う評価の項目と、点を付けなかったときの値。 */
export const usedCriteria = ratingConfig.evaluationCriteria.filter(({ enabled }) => enabled);
/** 計算を試すところで、点を変えられる項目。 */
const triedCriteria = ["timeResources", "security", "documentation"];

// --------------------------------------------------
// 種類
// --------------------------------------------------

/** 種類ごとの、入力欄と計算を作る。 */
function createKinds(locale: Locale) {
  const say = speaker(locale);
  const count = (value: number) => formatNumber(value) + say("件", "");
  const characters = (value: number) => formatNumber(value) + say("字", " chars");
  const outcomes: Record<string, string> = {
    CLOSED_COMPLETED: say("解決済み", "Completed"),
    OPEN: say("解決前", "Open"),
  };

  const pullRequests = say("プルリクエスト", "Pull requests");
  const issues = say("Issue", "Issues");
  const activity = say("全員の活動", "Everyone’s activity");
  const ossPoints = say("OSSの点", "Project points");
  const npm = say("npmの利用", "npm downloads");
  const stars = say("GitHubのスター", "GitHub stars");
  const pieces = say("件", "");
  const ratingUnit = say("点", "");

  /** 複数の種類で使う入力欄。 */
  const inputs = {
    letters: { key: "letters", label: say("文章", "Text"), unit: say("字", "chars"), limit: 1000 },
    lines: { key: "lines", label: say("変えた行", "Changed lines"), unit: say("行", "lines"), limit: 1000 },
    good: { key: "good", label: say("良い反応", "Positive reactions"), unit: "", limit: 50 },
    state: { key: "state", label: say("結果", "Outcome"), options: outcomes },
    wait: { key: "wait", label: say("返すまで", "Days to respond"), unit: say("日", "days"), limit: 30 },
    day: {
      key: "day",
      label: say("OSSが作られてから", "Since the OSS was created"),
      unit: say("日目", "days"),
      limit: 3650,
    },
  } satisfies Record<string, Input>;

  const lowest = (limit: number): [work: string, value: number] => [say(`最低 ${limit}`, `minimum ${limit}`), limit];
  /** 数に重みを掛ける。最低の値を下回るときは、最低の値にする。 */
  const scaled = (value: number, weight: number, limit: number): [work: string, value: number] =>
    value * weight < limit
      ? lowest(limit)
      : [`${formatNumber(value)} × ${weight}`, value * weight];
  /** 1日ごとに下げる。最低の値を下回るときは、最低の値にする。 */
  const declined = (decline: Decline, days: number): [work: string, value: number] => {
    const value = (decline.max_period - decline.minus_unit * days) * decline.weight;
    return value < decline.lower_limit
      ? lowest(decline.lower_limit)
      : [`${formatNumber(highest(decline))} − ${formatNumber(days)} × ${decline.minus_unit * decline.weight}`, value];
  };
  const timing = (decline: Decline, day: number) =>
    row(say("時期", "Timing"), say(`${formatNumber(day)}日目`, `day ${formatNumber(day)}`), ...declined(decline, day));

  /** 文章と、行数を数える作業では行の点を足す。 */
  const amount = (
    weight: { letter_count: number; letter_count_lower_limit: number; lines_of_code?: number; lines_of_code_lower_limit?: number },
    letters: number,
    lines: number,
  ) => {
    const label = say("量", "Amount");
    const text = scaled(letters, weight.letter_count, weight.letter_count_lower_limit);
    if (weight.lines_of_code === undefined) return row(label, characters(letters), ...text);

    const code = Math.max(lines * weight.lines_of_code, weight.lines_of_code_lower_limit!);
    return row(
      label,
      characters(letters) + (lines ? say(`、${formatNumber(lines)}行`, `, ${formatNumber(lines)} lines`) : ""),
      say(
        `文章${formatNumber(text[1])} + 行${formatNumber(code)}`,
        `text ${formatNumber(text[1])} + lines ${formatNumber(code)}`,
      ),
      text[1] + code,
    );
  };

  /**
   * 1つのリポジトリでの、活動の種類を作る。
   * keysは使う量で、計算に入れる要素もこれで決まる。
   */
  const repositoryActivity = (
    task: "create_commit_with_pr" | "create_pull_request" | "pr_review" | "create_issue" | "star" | "sponsor",
    did: string,
    name: string,
    keys: (keyof typeof inputs)[],
  ): Kind => {
    const weight = activityWeights[task];
    const { max_weight, ...period } = weight.repo_creation_to_task_period;
    return {
      did,
      whole: true,
      inputs: [...keys, "day" as const].map((key) => inputs[key]),
      rows: (values) => {
        const rows = [
          row(say("種類", "Type"), name, "", weight.task_type),
          timing({ ...period, weight: max_weight }, Number(values.day)),
        ];
        if ("amount_of_work" in weight) {
          rows.push(amount(weight.amount_of_work, Number(values.letters), Number(values.lines ?? 0)));
        }
        if ("amount_of_reaction" in weight) {
          const { good_reaction_count, good_reaction_count_lower_limit } = weight.amount_of_reaction;
          const good = Number(values.good);
          rows.push(
            row(
              say("反応", "Reactions"),
              say(`良い反応${good}`, `${good} positive`),
              ...scaled(good, good_reaction_count, good_reaction_count_lower_limit),
            ),
          );
        }
        if (keys.includes("state") && "state" in weight) {
          const state = String(values.state);
          const states: Record<string, number> = weight.state;
          rows.push(row(say("結果", "Outcome"), outcomes[state]!, "", states[state]!));
        }
        if ("response_speed" in weight) {
          const { max_weight: speed, ...response } = weight.response_speed;
          const wait = Number(values.wait);
          rows.push(
            row(
              say("速さ", "Speed"),
              say(`${wait}日後`, `after ${wait} ${wait === 1 ? "day" : "days"}`),
              ...declined({ ...response, weight: speed }, wait),
            ),
          );
        }
        return rows;
      },
    };
  };

  return {
    commit: repositoryActivity(
      "create_commit_with_pr",
      say("コミットした", "Committed"),
      say("コミット", "Commit"),
      ["letters", "lines"],
    ),
    pull: repositoryActivity(
      "create_pull_request",
      say("プルリクエストを出した", "Opened a pull request"),
      say("プルリクエスト", "Pull request"),
      ["letters", "good"],
    ),
    review: repositoryActivity("pr_review", say("レビューした", "Reviewed"), say("レビュー", "Review"), [
      "letters",
      "lines",
      "good",
      "wait",
    ]),
    issue: repositoryActivity("create_issue", say("Issueで報告した", "Opened an issue"), "Issue", [
      "letters",
      "good",
      "state",
    ]),
    star: repositoryActivity("star", say("スターを付けた", "Starred"), say("スター", "Star"), []),
    sponsor: repositoryActivity(
      "sponsor",
      say("スポンサーになった", "Became a sponsor"),
      say("スポンサー", "Sponsor"),
      [],
    ),

    article: {
      did: say("記事を書いた", "Wrote an article"),
      inputs: [
        { key: "likes", label: say("いいね", "Likes"), unit: "", limit: 100 },
        { key: "marks", label: say("ブックマーク", "Bookmarks"), unit: "", limit: 100 },
        { ...inputs.letters, limit: 10_000 },
        inputs.day,
      ],
      rows: (values) => {
        const { liked_count, bookmarked_count, letter_count, task_date } = articleConfig.weighting.zenn;
        const { period_weight, ...period } = task_date;
        const [likes, marks, letters] = [Number(values.likes), Number(values.marks), Number(values.letters)];
        return [
          row(
            say("いいね", "Likes"),
            formatNumber(likes),
            ...scaled(likes, liked_count.weight, liked_count.lower_limit),
          ),
          row(
            say("ブックマーク", "Bookmarks"),
            formatNumber(marks),
            ...scaled(marks, bookmarked_count.weight, bookmarked_count.lower_limit),
          ),
          row(
            inputs.letters.label,
            characters(letters),
            ...scaled(letters, letter_count.weight, letter_count.lower_limit),
          ),
          timing({ ...period, weight: period_weight }, Number(values.day)),
        ];
      },
    },

    share: {
      did: say("OSSの開発に参加した", "Took part in a project"),
      inputs: [
        { key: "commits", label: say("コミット", "Commits"), unit: pieces, limit: 35_000 },
        { key: "pullRequests", label: pullRequests, unit: pieces, limit: 7000 },
        { key: "issues", label: issues, unit: pieces, limit: 12_000 },
        { key: "ossPoints", label: ossPoints, unit: ratingUnit, limit: 3000 },
        { key: "activity", label: activity, unit: pieces, limit: 210_000 },
      ],
      rows: (values) => {
        const { weights } = formula;
        const own = (key: string, label: string, weight: number) => {
          const value = Number(values[key]);
          return row(
            label,
            count(value),
            weight === 1 ? "" : `${formatNumber(value)} × ${weight}`,
            value * weight,
            "+",
          );
        };
        const rows = [
          own("commits", say("コミット", "Commits"), weights.commit),
          own("pullRequests", pullRequests, weights.pullRequest),
          own("issues", issues, weights.issue),
        ];
        const personal = rows.reduce((sum, { value }) => sum + value, 0);
        const [worth, everyone] = [Number(values.ossPoints), Number(values.activity)];
        return [
          ...rows,
          row(ossPoints, formatNumber(worth) + ratingUnit, "", worth),
          // 全員の活動には本人の分も入るので、本人の活動より少なくならない。
          row(activity, count(everyone), "", Math.max(everyone, personal, 1), "÷"),
        ];
      },
    },

    used: {
      did: say("使われた数", "Usage"),
      inputs: [
        { key: "npm", label: npm, unit: say("回", ""), limit: 200_000 },
        { key: "stars", label: stars, unit: say("個", ""), limit: 50_000 },
      ],
      rows: (values) => {
        const { npm_download_count, github_star_count } = usageConfig.weighting;
        const [downloads, starred] = [Number(values.npm), Number(values.stars)];
        return [
          row(
            npm,
            formatNumber(downloads) + say("回", ""),
            `${formatNumber(downloads)} × ${npm_download_count.per_install}`,
            downloads * npm_download_count.per_install,
          ),
          row(
            stars,
            formatNumber(starred) + say("個", ""),
            `${formatNumber(starred)} × ${github_star_count.per_star}`,
            starred * github_star_count.per_star,
            "+",
          ),
        ];
      },
    },

    rated: {
      did: say("項目の平均", "Average rating"),
      inputs: triedCriteria.map((key) => ({
        key,
        label: criteria[key]![locale],
        unit: ratingUnit,
        limit: 5,
      })),
      rows: (values) => {
        const others = usedCriteria.filter(({ key }) => !triedCriteria.includes(key));
        const sum = others.reduce((total, { value }) => total + value, 0);
        const usual = sum / others.length;
        return [
          ...triedCriteria.map((key) => {
            const value = Number(values[key]);
            return row(criteria[key]![locale], value + ratingUnit, "", value, "+");
          }),
          row(
            say(`ほか${others.length}項目`, `${others.length} other items`),
            say(`${usual}点ずつ`, `${usual} each`),
            `${others.length} × ${usual}`,
            sum,
            "+",
          ),
          row(say("項目の数", "Number of items"), String(usedCriteria.length), "", usedCriteria.length, "÷"),
        ];
      },
    },
  } satisfies Record<string, Kind>;
}

export type KindId = keyof ReturnType<typeof createKinds>;

/** 言語に合わせた、すべての種類を返す。 */
export const kindsOf = (locale: Locale): Record<KindId, Kind> => createKinds(locale);

// --------------------------------------------------
// 点
// --------------------------------------------------

const operations = {
  "": (_total: number, value: number) => value,
  "×": (total: number, value: number) => total * value,
  "÷": (total: number, value: number) => total / value,
  "+": (total: number, value: number) => total + value,
};

/** 量から、計算の行と点を作る。 */
export function measure(kind: Kind, values: Values): { rows: Row[]; point: number } {
  const rows = kind.rows(values).map((one, index) => (index === 0 ? { ...one, sign: "" as const } : one));
  const total = rows.reduce((sum, { value, sign }) => operations[sign](sum, value), 0);

  return { rows, point: kind.whole ? Math.round(total) : roundPoints(total) };
}
