/**
 * 作業の種類ごとの、量の入力欄と点の計算。
 * 重みは各スクリプトの設定から読む。
 * 式は、スクリプトの関数を読み込むか、同じものを実装する。
 * ページ（ビルド時）と、ブラウザの両方で使う。
 * @see ../../../docs/specification/v0.3/main.ja.md 計算を試すところ
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md スクリプトのページ
 * @see ../evaluation-points.test.ts
 * @see ../script-points.test.ts
 */
import adminConfig from "../../../src/calc-contrib/admin-open-collective/config.json" with { type: "json" };
import answerConfig from "../../../src/calc-contrib/answer-stack-overflow/config.json" with { type: "json" };
import devToConfig from "../../../src/calc-contrib/article-dev-to/config.json" with { type: "json" };
import qiitaConfig from "../../../src/calc-contrib/article-qiita/config.json" with { type: "json" };
import zennConfig from "../../../src/calc-contrib/article-zenn/config.json" with { type: "json" };
import activityConfig from "../../../src/calc-contrib/code-github/config.json" with { type: "json" };
import {
  KINDS,
  score,
  type Kind as ActivityKind,
} from "../../../src/calc-contrib/code-github/factors.ts";
import { degree } from "../../../src/calc-contrib/common/score.ts";
import extensionConfig from "../../../src/calc-contrib/extension-chrome-web-store/config.json" with { type: "json" };
import { ratingRatio } from "../../../src/calc-contrib/extension-chrome-web-store/rating.ts";
import githubSponsorConfig from "../../../src/calc-contrib/sponsor-github/config.json" with { type: "json" };
import sponsorConfig from "../../../src/calc-contrib/sponsor-open-collective/config.json" with { type: "json" };
import translationConfig from "../../../src/calc-contrib/translation-github/config.json" with { type: "json" };
import vulnerabilityConfig from "../../../src/calc-contrib/vulnerability-github/config.json" with { type: "json" };
import libraryConfig from "../../../src/github-oss-contrib/config.json" with { type: "json" };
import { libraryScore } from "../../../src/github-oss-contrib/score.ts";
import formula from "../../../src/oss-contributor-ranking/config/formulas/f1.json" with { type: "json" };
import { formatNumber, roundPoints } from "./format.ts";
import { speaker, type Locale } from "./locale.ts";

export { activityConfig, formula, libraryConfig };

/** 共通の式で採点する種類の、満点と、数で測るときの基準値。 */
export const scoring = {
  ...translationConfig,
  ...vulnerabilityConfig,
  articleZenn: zennConfig.article,
  articleQiita: qiitaConfig.article,
  articleDevTo: devToConfig.article,
  ...answerConfig,
  ...sponsorConfig,
  githubSponsorship: githubSponsorConfig.sponsorship,
  ...adminConfig,
  ...extensionConfig,
};

// --------------------------------------------------
// 型
// --------------------------------------------------

/** 量。キーは入力欄の名前。 */
export type Values = Record<string, number | string>;

/**
 * 数の入力欄。
 * limitはバーの上限で、cappedなら、それより大きい数は入れられない。
 * stepは、バーの動く細かさ。
 */
type NumberInput = {
  key: string;
  label: string;
  unit: string;
  limit: number;
  capped?: true;
  step?: number;
};
/** 量の入力欄。数はバーと数字で、選択肢はボタンか一覧で選ぶ。 */
export type Input = NumberInput | { key: string; label: string; options: Record<string, string> };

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

/** GitHubの活動の種類ごとの決まりのうち、入力欄と計算の行に使うもの。 */
type ActivityRule = {
  max: number;
  work?: number;
  reaction?: boolean;
  speed?: number;
  period?: boolean;
};

/**
 * 変えた行数も、量に数えるGitHubの活動。
 * ほかの活動では、文字数だけを数える。
 */
const activitiesWithLines: ActivityKind[] = [
  "pull_request",
  "co_author",
  "direct_commit",
  "review",
  "pull_request_close",
];

const DAYS_PER_YEAR = 365;

/** パッケージの管理ツールの名前。 */
export const registries: Record<keyof typeof libraryConfig.downloads.baselines, string> = {
  npm: "npm",
  jsr: "JSR",
  pypi: "PyPI",
  crates: "crates.io",
  packagist: "Packagist",
  cran: "CRAN",
  homebrew: "Homebrew",
  pub: "pub.dev",
  hex: "Hex",
  rubygems: "RubyGems",
  nuget: "NuGet",
  docker: "Docker Hub",
  conda: "conda-forge",
};

// --------------------------------------------------
// 種類
// --------------------------------------------------

/** 種類ごとの、入力欄と計算を作る。 */
function createKinds(locale: Locale) {
  const say = speaker(locale);
  const count = (value: number) => formatNumber(value) + say("件", "");
  const pullRequests = say("プルリクエスト", "Pull requests");
  const issues = say("Issue", "Issues");
  const activity = say("全員の活動", "Everyone’s activity");
  const ossPoints = say("OSSの点", "Project points");
  const pieces = say("件", "");
  const pointUnit = say("点", "");

  // --------------------------------------------------
  // 共通の式：満点 × 度合い
  // --------------------------------------------------

  const fullPoints = (max: number) => row(say("満点", "Full points"), "", "", max);
  const countInput: NumberInput = { key: "count", label: say("件数", "Count"), unit: pieces, limit: 30 };
  const dayInput: NumberInput = { key: "count", label: say("日数", "Days"), unit: say("日", ""), limit: 30 };

  const monthInput: NumberInput = {
    key: "count",
    label: say("月数", "Months"),
    unit: say("か月", ""),
    limit: 24,
  };

  /** 承認で決まる種類。どれも度合いが1なので、満点に件数を掛ける。 */
  const approved = ({ max }: { max: number }, did: string, input = countInput): Kind => ({
    did,
    inputs: [input],
    rows: (values) => {
      const value = Number(values.count);
      return [fullPoints(max), row(input.label, formatNumber(value) + input.unit, "", value)];
    },
  });

  /** 数で測る種類の、度合い。 */
  const degreeRow = (seen: string, value: number, half: number) =>
    row(
      say("度合い", "Degree"),
      seen,
      `${formatNumber(value)} ÷ (${formatNumber(value)} + ${formatNumber(half)})`,
      degree(value, half),
    );

  const article = ({ max, half }: { max: number; half: number }, reactions: string): Kind => {
    const inputs = [
      { key: "likes", label: reactions, unit: "", limit: 100 },
      { key: "marks", label: say("ブックマーク", "Bookmarks"), unit: "", limit: 100 },
    ];
    return {
      did: say("記事を書いた", "Wrote an article"),
      inputs,
      rows: (values) => {
        const seen = inputs.map(({ key, label }) => {
          const value = formatNumber(Number(values[key]));
          return say(`${label}${value}`, `${label} ${value}`);
        });
        return [
          fullPoints(max),
          degreeRow(seen.join(say("、", ", ")), Number(values.likes) + Number(values.marks), half),
        ];
      },
    };
  };

  // --------------------------------------------------
  // GitHubの活動：基本の点 × 種類に掛かる倍率
  // --------------------------------------------------

  const activityNames: Record<ActivityKind, string> = {
    pull_request: say("プルリクエストがマージされた", "Got a pull request merged"),
    co_author: say("マージされたプルリクエストを共同で書いた", "Co-authored a merged pull request"),
    direct_commit: say("直接コミットした", "Committed directly"),
    opened_pull_request: say("プルリクエストを作った", "Opened a pull request"),
    review: say("レビューした", "Reviewed a pull request"),
    pull_request_close: say("プルリクエストを閉じた", "Closed a pull request"),
    issue: say("Issueを作った", "Opened an issue"),
    completed_issue: say("作ったIssueが完了した", "Opened an issue that was completed"),
    issue_close: say("Issueを閉じた", "Closed an issue"),
    discussion: say("Discussionを作った", "Opened a discussion"),
    discussion_answer: say("回答が選ばれた", "Gave the chosen answer"),
    release: say("リリースを公開した", "Published a release"),
    comment: say("コメントした", "Commented"),
    label: say("ラベルを付けた", "Added a label"),
    assign: say("担当を割り当てた", "Assigned someone"),
    reaction: say("リアクションを付けた", "Added a reaction"),
    fork: say("フォークした", "Forked the repository"),
    star: say("スターを付けた", "Starred the repository"),
    watch: say("ウォッチした", "Watched the repository"),
  };

  /** 日数や年数に、単位を付ける。 */
  const daysText = (value: number) =>
    formatNumber(value) + say("日", value === 1 ? " day" : " days");
  const yearsText = (value: number) =>
    formatNumber(value) + say("年", value === 1 ? " year" : " years");

  /** 早いほど大きくなる倍率の計算。limitを過ぎると、足すものがなくなる。 */
  const earlyWork = (value: number, limit: number, weight: number) =>
    `1 + ${weight} × ${value < limit ? `(1 − ${formatNumber(value)} ÷ ${limit})` : 0}`;

  const githubActivity = (kind: ActivityKind): Kind => {
    const rule: ActivityRule = activityConfig.kinds[kind];
    const { work, reaction, speed, period } = activityConfig.factors;
    const hasLines = activitiesWithLines.includes(kind);
    const oldest = period.days / DAYS_PER_YEAR;
    const inputs: NumberInput[] = [];
    if (hasLines) {
      inputs.push({
        key: "lines",
        label: say("変えた行数", "Lines changed"),
        unit: say("行", ""),
        limit: 1000,
      });
    }
    if (rule.work) {
      inputs.push({
        key: "characters",
        label: say("文字数", "Characters"),
        unit: say("字", ""),
        limit: 2000,
      });
    }
    if (rule.reaction) {
      inputs.push(
        { key: "good", label: say("良い反応", "Good reactions"), unit: pieces, limit: 20 },
        { key: "bad", label: say("悪い反応", "Bad reactions"), unit: pieces, limit: 20 },
      );
    }
    if (rule.speed) {
      inputs.push({
        key: "days",
        label: say("対応までの日数", "Days to respond"),
        unit: say("日", ""),
        limit: rule.speed,
      });
    }
    if (rule.period) {
      inputs.push({
        key: "years",
        label: say("リポジトリの古さ", "Age of the repository"),
        unit: say("年", "years"),
        limit: oldest,
      });
    }

    return {
      did: activityNames[kind],
      inputs,
      rows: (values) => {
        // 種類を切り替えても量を残すため、valuesには、この種類で使わない行数も入る。
        const lines = hasLines ? Number(values.lines) : 0;
        const [characters, good, bad] = [
          Number(values.characters),
          Number(values.good),
          Number(values.bad),
        ];
        const [days, years] = [Number(values.days), Number(values.years)];
        const { factors } = score(kind, {
          lines,
          characters,
          good,
          bad,
          days,
          repositoryDays: years * DAYS_PER_YEAR,
        });

        const rows = [row(say("基本の点", "Base points"), "", "", rule.max)];
        if (factors.work !== undefined) {
          const seenLines = formatNumber(lines) + say("行、", " lines, ");
          const seenCharacters = formatNumber(characters) + say("字", " characters");
          const amount = `${formatNumber(characters)} ÷ ${work.charactersPerLine}`;
          const total = formatNumber(lines + characters / work.charactersPerLine);
          rows.push(
            row(
              say("作業量", "Work"),
              hasLines ? seenLines + seenCharacters : seenCharacters,
              `${work.base} + (${hasLines ? `${formatNumber(lines)} + ${amount}` : amount}) ÷ (${total} + ${rule.work})`,
              factors.work,
            ),
          );
        }
        if (factors.reaction !== undefined) {
          const part = (weight: number, count: number) =>
            `${weight} × ${formatNumber(count)} ÷ (${formatNumber(count)} + ${reaction.half})`;
          rows.push(
            row(
              say("反応", "Reaction"),
              say(
                `良い${formatNumber(good)}、悪い${formatNumber(bad)}`,
                `${formatNumber(good)} good, ${formatNumber(bad)} bad`,
              ),
              `1 + ${part(reaction.good, good)}${bad > 0 ? ` − ${part(reaction.bad, bad)}` : ""}`,
              factors.reaction,
            ),
          );
        }
        if (factors.speed !== undefined) {
          const work = earlyWork(days, rule.speed!, speed.weight);
          rows.push(row(say("速さ", "Speed"), daysText(days), work, factors.speed));
        }
        if (factors.period !== undefined) {
          const work = earlyWork(years, oldest, period.weight);
          rows.push(row(say("時期", "Period"), yearsText(years), work, factors.period));
        }
        return rows;
      },
    };
  };
  const activities = Object.fromEntries(
    KINDS.map((kind) => [kind, githubActivity(kind)]),
  ) as Record<ActivityKind, Kind>;

  return {
    ...activities,

    translation: approved(
      scoring.translation,
      say("翻訳のプルリクエストがマージされた", "Got translation pull requests merged"),
      dayInput,
    ),
    vulnerability: approved(scoring.vulnerability, say("脆弱性を報告した", "Reported a vulnerability")),

    articleZenn: article(scoring.articleZenn, say("いいね", "Likes")),
    articleQiita: article(scoring.articleQiita, say("いいね", "Likes")),
    articleDevTo: article(scoring.articleDevTo, say("リアクション", "Reactions")),

    answer: {
      did: say("回答した", "Answered"),
      inputs: [
        { key: "votes", label: say("票", "Votes"), unit: "", limit: 50 },
        {
          key: "accepted",
          label: say("質問者の採用", "Accepted by the asker"),
          options: { no: say("なし", "No"), yes: say("あり", "Yes") },
        },
      ],
      rows: (values) => {
        const { max, half } = scoring.answer;
        const votes = Number(values.votes);
        const accepted = say("採用", "Accepted");
        return [
          fullPoints(max),
          values.accepted === "yes"
            ? row(say("度合い", "Degree"), accepted, accepted, 1)
            : degreeRow(say(`${formatNumber(votes)}票`, `Votes ${formatNumber(votes)}`), votes, half),
        ];
      },
    },

    sponsorship: {
      did: say("寄付した", "Donated"),
      inputs: [
        {
          key: "dollars",
          label: say("1か月の合計", "Total in a month"),
          unit: say("ドル", "USD"),
          limit: 200,
        },
      ],
      rows: (values) => {
        const { max, half } = scoring.sponsorship;
        const dollars = Number(values.dollars);
        return [
          fullPoints(max),
          degreeRow(say(`${formatNumber(dollars)}ドル`, `$${formatNumber(dollars)}`), dollars, half),
        ];
      },
    },

    githubSponsorship: approved(
      scoring.githubSponsorship,
      say("支援した", "Sponsored"),
      monthInput,
    ),

    administration: approved(
      scoring.administration,
      say("寄付の窓口を管理した", "Managed a page that receives donations"),
      monthInput,
    ),

    extension: {
      did: say("拡張機能を公開した", "Published an extension"),
      inputs: [
        { key: "users", label: say("利用者", "Users"), unit: say("人", ""), limit: 20_000 },
        { key: "stars", label: say("星の平均", "Average stars"), unit: "", limit: 5, capped: true, step: 0.1 },
        { key: "ratings", label: say("評価の件数", "Number of ratings"), unit: pieces, limit: 200 },
      ],
      rows: (values) => {
        const { max, half, rating, ratingCount } = scoring.extension;
        const [users, stars, ratings] = [Number(values.users), Number(values.stars), Number(values.ratings)];
        const [average, rated] = [formatNumber(stars), formatNumber(ratings)];
        return [
          fullPoints(max),
          degreeRow(formatNumber(users) + say("人", " users"), users, half),
          row(
            say("評価の割合", "Rating ratio"),
            say(`星${average}（${rated}件）`, `${average} stars (${rated})`),
            `(${average} × ${rated} + ${rating} × ${ratingCount}) ÷ (${rated} + ${ratingCount}) ÷ 5`,
            ratingRatio(stars, ratings),
          ),
        ];
      },
    },

    // --------------------------------------------------
    // ほかのスクリプトの式
    // --------------------------------------------------

    share: {
      did: say("OSSの開発に参加した", "Took part in a project"),
      inputs: [
        { key: "commits", label: say("コミット", "Commits"), unit: pieces, limit: 35_000 },
        { key: "pullRequests", label: pullRequests, unit: pieces, limit: 7000 },
        { key: "issues", label: issues, unit: pieces, limit: 12_000 },
        { key: "ossPoints", label: ossPoints, unit: pointUnit, limit: 3000 },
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
          row(ossPoints, formatNumber(worth) + pointUnit, "", worth),
          // 全員の活動には本人の分も入るので、本人の活動より少なくならない。
          row(activity, count(everyone), "", Math.max(everyone, personal, 1), "÷"),
        ];
      },
    },

    library: {
      did: say("ライブラリとして使われた", "Used as a library"),
      inputs: [
        { key: "registry", label: say("管理ツール", "Registry"), options: registries },
        {
          key: "downloads",
          label: say("月のダウンロード数", "Downloads in a month"),
          unit: say("回", ""),
          limit: 10_000_000,
        },
        { key: "stars", label: say("スター数", "Stars"), unit: say("個", ""), limit: 50_000 },
      ],
      rows: (values) => {
        const { downloads, stars } = libraryConfig;
        const registry = values.registry as keyof typeof registries;
        const baseline = downloads.baselines[registry];
        const [downloaded, starred] = [Number(values.downloads), Number(values.stars)];
        const points = libraryScore({
          packages: [{ downloads: downloaded, baseline }],
          stars: starred,
        });
        const work = (max: number, value: number, half: number) =>
          `${max} × ${formatNumber(value)} ÷ (${formatNumber(value)} + ${formatNumber(half)})`;
        return [
          row(
            say("ダウンロード数", "Downloads"),
            `${registries[registry]} ${formatNumber(downloaded)}${say("回", "")}`,
            work(downloads.max, downloaded, baseline),
            points.downloadPoints,
          ),
          row(
            say("スター数", "Stars"),
            formatNumber(starred) + say("個", ""),
            work(stars.max, starred, stars.half),
            points.starPoints,
            "+",
          ),
        ];
      },
    },

    dependency: {
      did: say("依存先として使われた", "Used as a dependency"),
      inputs: [
        {
          key: "points",
          label: say("ライブラリの点", "Library points"),
          unit: pointUnit,
          limit: libraryConfig.downloads.max + libraryConfig.stars.max,
        },
        {
          key: "own",
          label: say("本体に残す割合", "Share the library keeps"),
          unit: "",
          limit: 1,
          capped: true,
          step: 0.05,
        },
        {
          key: "weight",
          label: say("その依存先の重み", "Weight of the dependency"),
          unit: "",
          limit: 10,
        },
        { key: "total", label: say("重みの合計", "Total weight"), unit: "", limit: 200 },
      ],
      rows: (values) => {
        const [points, own, weight] = [
          Number(values.points),
          Number(values.own),
          Number(values.weight),
        ];
        // 合計にはその依存先の重みも入るので、その重みより小さくならない。
        // 合計が0なら、依存先の点は0になる。
        const total = Math.max(Number(values.total), weight) || 1;
        return [
          row(
            say("ライブラリの点", "Library points"),
            formatNumber(points) + pointUnit,
            "",
            points,
          ),
          row(
            say("依存先に分ける割合", "Share for dependencies"),
            say(`本体に${formatNumber(own)}`, `Library keeps ${formatNumber(own)}`),
            `1 − ${formatNumber(own)}`,
            1 - own,
          ),
          row(
            say("その依存先の重み", "Weight of the dependency"),
            formatNumber(weight),
            "",
            weight,
          ),
          row(say("重みの合計", "Total weight"), formatNumber(total), "", total, "÷"),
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

  return { rows, point: roundPoints(total) };
}
