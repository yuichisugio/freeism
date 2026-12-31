/**
 * 作業の種類ごとの、量の入力欄と点の計算。
 * 重みは各スクリプトの設定から読み、式はスクリプトと同じものを実装する。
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
import codeConfig from "../../../src/calc-contrib/code-github/config.json" with { type: "json" };
import { degree } from "../../../src/calc-contrib/common/score.ts";
import extensionConfig from "../../../src/calc-contrib/extension-chrome-web-store/config.json" with { type: "json" };
import { ratingRatio } from "../../../src/calc-contrib/extension-chrome-web-store/rating.ts";
import sponsorConfig from "../../../src/calc-contrib/sponsor-open-collective/config.json" with { type: "json" };
import translationConfig from "../../../src/calc-contrib/translation-github/config.json" with { type: "json" };
import vulnerabilityConfig from "../../../src/calc-contrib/vulnerability-github/config.json" with { type: "json" };
import ratingConfig from "../../../src/dependencies-oss-contrib/config.json" with { type: "json" };
import usageConfig from "../../../src/github-oss-contrib/config.json" with { type: "json" };
import formula from "../../../src/oss-contributor-ranking/config/formulas/f1.json" with { type: "json" };
import { formatNumber, roundPoints } from "./format.ts";
import { speaker, type Locale, type Text } from "./locale.ts";

export { formula, usageConfig };

/** 共通の式で採点する種類の、満点と、数で測るときの基準値。 */
export const scoring = {
  ...codeConfig,
  ...translationConfig,
  ...vulnerabilityConfig,
  articleZenn: zennConfig.article,
  articleQiita: qiitaConfig.article,
  articleDevTo: devToConfig.article,
  ...answerConfig,
  ...sponsorConfig,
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
/** 量の入力欄。数はバーと数字で、選択肢はボタンで選ぶ。 */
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
  const pullRequests = say("プルリクエスト", "Pull requests");
  const issues = say("Issue", "Issues");
  const activity = say("全員の活動", "Everyone’s activity");
  const ossPoints = say("OSSの点", "Project points");
  const npm = say("npmの利用", "npm downloads");
  const stars = say("GitHubのスター", "GitHub stars");
  const pieces = say("件", "");
  const ratingUnit = say("点", "");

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

  return {
    pull_request: approved(
      scoring.pull_request,
      say("プルリクエストがマージされた", "Got a pull request merged"),
    ),
    direct_commit: approved(scoring.direct_commit, say("直接コミットした", "Committed directly"), dayInput),
    review: approved(scoring.review, say("レビューした", "Reviewed")),
    completed_issue: approved(
      scoring.completed_issue,
      say("報告したIssueが完了した", "Reported an issue that was completed"),
    ),
    discussion_answer: approved(
      scoring.discussion_answer,
      say("回答が選ばれた", "Gave the chosen answer"),
    ),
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
        capped: true,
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

  return { rows, point: roundPoints(total) };
}
