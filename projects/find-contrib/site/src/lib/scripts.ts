/**
 * サイトに載せるスクリプトの一覧。
 * 名前と使い方は各フォルダのscript.jsonから読み、ここにはサイトだけで使うものを書く。
 * @see ../../../docs/specification/v0.3/main.ja.md 載せる評価
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md script.json
 * @see ./scripts.test.ts
 */
import adminOpenCollective from "../../../src/calc-contrib/admin-open-collective/script.json" with { type: "json" };
import answerStackOverflow from "../../../src/calc-contrib/answer-stack-overflow/script.json" with { type: "json" };
import articleDevTo from "../../../src/calc-contrib/article-dev-to/script.json" with { type: "json" };
import articleQiita from "../../../src/calc-contrib/article-qiita/script.json" with { type: "json" };
import articleZenn from "../../../src/calc-contrib/article-zenn/script.json" with { type: "json" };
import { KINDS as activityKinds } from "../../../src/calc-contrib/code-github/factors.ts";
import codeGithub from "../../../src/calc-contrib/code-github/script.json" with { type: "json" };
import extensionChrome from "../../../src/calc-contrib/extension-chrome-web-store/script.json" with { type: "json" };
import sponsorGithub from "../../../src/calc-contrib/sponsor-github/script.json" with { type: "json" };
import sponsorOpenCollective from "../../../src/calc-contrib/sponsor-open-collective/script.json" with { type: "json" };
import translationGithub from "../../../src/calc-contrib/translation-github/script.json" with { type: "json" };
import vulnerabilityGithub from "../../../src/calc-contrib/vulnerability-github/script.json" with { type: "json" };
import githubOss from "../../../src/github-oss-contrib/script.json" with { type: "json" };
import contributorRanking from "../../../src/oss-contributor-ranking/script.json" with { type: "json" };
import softwareDependencies from "../../../src/software-dependencies/script.json" with { type: "json" };
import type { KindId, Values } from "./kinds.ts";
import type { Text } from "./locale.ts";

/** 各フォルダのscript.jsonの形。 */
export interface Script {
  /** 算出か発見。サイトには算出だけを載せる。 */
  kind: "score" | "find";
  target: "people" | "oss";
  name: Text;
  /** 一覧に出す、使う記録。 */
  summary: Text;
  /** 評価軸の名前。算出するスクリプトだけが持つ。 */
  axis?: Text;
  tools: string[];
  /** Pointsに登録するCSVを出すか。 */
  pointsCsv: boolean;
  /** AIが利用者に最初に聞くこと。 */
  ask: Text;
  steps: { name: Text; command: string }[];
  /** AIが点を説明するための、式と重みの要約。 */
  rules: Text[];
}

/** 1つの作業。nameは、作業ではなくOSSごとに分けるときの、OSSの名前。 */
export type Deed = { kind: KindId; values: Values; name?: string };

/** サイトに載せるスクリプト。 */
export type SiteScript = Script & {
  folder: string;
  /** アイコンの線。24×24の中に描く。 */
  icon: string;
  /** 計算を試すところで選べる作業の種類。 */
  kinds: KindId[];
  /** 結果の例。名前と数は架空のもので、点の高い順に並べる。 */
  examples: { name: string; deeds: Deed[] }[];
};

/** 実際の結果を見せるスクリプトのフォルダ。 */
export const RANKING_FOLDER = "oss-contributor-ranking";

/** 計算方法のページの、共通の式の見出しのid。 */
export const SCORING_ID = "scoring";

/** 計算方法のページの、GitHubでの活動の種類の見出しのid。 */
export const ACTIVITIES_ID = "activities";

/** 読み込んだJSONを、script.jsonの形として扱う。 */
const load = (script: unknown) => script as Script;

/** GitHubの活動で、計算を試すところに最初に入れる量。種類に要るものだけが、入力欄と計算に出る。 */
const activityValues: Values = { lines: 80, characters: 400, good: 2, bad: 0, days: 1, years: 5 };

const articleIcon = '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5"/>';

const heartIcon =
  '<path d="M12 20c-5-3.5-8.5-6.8-8.5-10.8a4.6 4.6 0 0 1 8.5-2.4a4.6 4.6 0 0 1 8.5 2.4c0 4-3.5 7.3-8.5 10.8z"/>';

/** 人の貢献に点を付ける評価。src/calc-contrib/に置く。 */
export const evaluations: SiteScript[] = [
  {
    ...load(codeGithub),
    folder: "code-github",
    icon: '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 7.5v9M18 10.5c0 4-6 3-11 6.5"/>',
    kinds: activityKinds,
    examples: [
      {
        name: "alice",
        deeds: [
          {
            kind: "pull_request",
            values: { lines: 120, characters: 600, good: 4, bad: 0, years: 5 },
          },
          { kind: "comment", values: { characters: 200, good: 1, bad: 0, days: 0, years: 5 } },
        ],
      },
      {
        name: "bob",
        deeds: [
          {
            kind: "review",
            values: { lines: 120, characters: 300, good: 1, bad: 0, days: 1, years: 5 },
          },
          {
            kind: "pull_request_close",
            values: { lines: 120, characters: 600, days: 3, years: 5 },
          },
        ],
      },
      {
        name: "carol",
        deeds: [
          { kind: "completed_issue", values: { characters: 800, good: 6, bad: 0, years: 5 } },
          { kind: "comment", values: { characters: 60, good: 0, bad: 8, days: 2, years: 5 } },
        ],
      },
    ],
  },
  {
    ...load(translationGithub),
    folder: "translation-github",
    icon: '<path d="M4 6h9M8.5 4v2M11 6c-1 4-3.5 6.5-7 8M6 9c1 2.5 3 4 5.5 5M12.5 20l4-9l4 9M14 17h5"/>',
    kinds: ["translation"],
    examples: [
      { name: "erin", deeds: [{ kind: "translation", values: { count: 4 } }] },
      { name: "alice", deeds: [{ kind: "translation", values: { count: 1 } }] },
    ],
  },
  {
    ...load(vulnerabilityGithub),
    folder: "vulnerability-github",
    icon: '<path d="M12 3l7.5 3v5.5c0 4.5-3 8-7.5 9.5c-4.5-1.5-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15 10"/>',
    kinds: ["vulnerability"],
    examples: [
      { name: "bob", deeds: [{ kind: "vulnerability", values: { count: 2 } }] },
      { name: "dave", deeds: [{ kind: "vulnerability", values: { count: 1 } }] },
    ],
  },
  {
    ...load(articleZenn),
    folder: "article-zenn",
    icon: articleIcon,
    kinds: ["articleZenn"],
    examples: [
      {
        name: "alice",
        deeds: [
          { kind: "articleZenn", values: { likes: 22, marks: 8 } },
          { kind: "articleZenn", values: { likes: 11, marks: 4 } },
        ],
      },
      { name: "erin", deeds: [{ kind: "articleZenn", values: { likes: 8, marks: 2 } }] },
    ],
  },
  {
    ...load(articleQiita),
    folder: "article-qiita",
    icon: articleIcon,
    kinds: ["articleQiita"],
    examples: [
      {
        name: "alice",
        deeds: [
          { kind: "articleQiita", values: { likes: 7, marks: 2 } },
          { kind: "articleQiita", values: { likes: 1, marks: 0 } },
        ],
      },
      { name: "carol", deeds: [{ kind: "articleQiita", values: { likes: 3, marks: 3 } }] },
    ],
  },
  {
    ...load(articleDevTo),
    folder: "article-dev-to",
    icon: articleIcon,
    kinds: ["articleDevTo"],
    examples: [
      { name: "erin", deeds: [{ kind: "articleDevTo", values: { likes: 25, marks: 2 } }] },
      { name: "bob", deeds: [{ kind: "articleDevTo", values: { likes: 3, marks: 0 } }] },
    ],
  },
  {
    ...load(answerStackOverflow),
    folder: "answer-stack-overflow",
    icon: '<path d="M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5"/>',
    kinds: ["answer"],
    examples: [
      {
        name: "carol",
        deeds: [
          { kind: "answer", values: { votes: 5, accepted: "no" } },
          { kind: "answer", values: { votes: 2, accepted: "yes" } },
        ],
      },
      { name: "bob", deeds: [{ kind: "answer", values: { votes: 15, accepted: "no" } }] },
    ],
  },
  {
    ...load(sponsorOpenCollective),
    folder: "sponsor-open-collective",
    icon: heartIcon,
    kinds: ["sponsorship"],
    examples: [
      { name: "dave", deeds: [{ kind: "sponsorship", values: { dollars: 80 } }] },
      { name: "erin", deeds: [{ kind: "sponsorship", values: { dollars: 5 } }] },
    ],
  },
  {
    ...load(sponsorGithub),
    folder: "sponsor-github",
    icon: heartIcon,
    kinds: ["githubSponsorship"],
    examples: [
      { name: "heidi", deeds: [{ kind: "githubSponsorship", values: { count: 3 } }] },
      { name: "bob", deeds: [{ kind: "githubSponsorship", values: { count: 1 } }] },
    ],
  },
  {
    ...load(adminOpenCollective),
    folder: "admin-open-collective",
    icon: '<path d="M4 9.5L12 4l8 5.5zM6 9.5V17M10 9.5V17M14 9.5V17M18 9.5V17M4 20h16M5 17h14"/>',
    kinds: ["administration"],
    examples: [
      { name: "grace", deeds: [{ kind: "administration", values: { count: 2 } }] },
      { name: "alice", deeds: [{ kind: "administration", values: { count: 1 } }] },
    ],
  },
  {
    ...load(extensionChrome),
    folder: "extension-chrome-web-store",
    icon: '<path d="M4 8h4.4a2.4 2.4 0 1 1 3.8 0H17v4.4a2.4 2.4 0 1 1 0 3.8V20H4z"/>',
    kinds: ["extension"],
    examples: [
      { name: "alice", deeds: [{ kind: "extension", values: { users: 9000, stars: 4.5, ratings: 90 } }] },
      { name: "carol", deeds: [{ kind: "extension", values: { users: 1000, stars: 3.2, ratings: 5 } }] },
    ],
  },
];

/** 一覧に並べる順の、サイトに載せるスクリプト。 */
export const siteScripts: SiteScript[] = [
  ...evaluations,
  {
    ...load(contributorRanking),
    folder: RANKING_FOLDER,
    icon: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17c-5-5-5-12 0-17"/>',
    kinds: ["share"],
    examples: [],
  },
  {
    ...load(githubOss),
    folder: "github-oss-contrib",
    icon: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5l4.5-4.5M4 20h16"/>',
    kinds: ["library"],
    examples: [
      {
        name: "oss-a",
        deeds: [
          { kind: "library", values: { registry: "npm", downloads: 5_000_000, stars: 12_000 } },
        ],
      },
      {
        name: "oss-b",
        deeds: [{ kind: "library", values: { registry: "pypi", downloads: 900_000, stars: 9000 } }],
      },
    ],
  },
  {
    ...load(softwareDependencies),
    folder: "software-dependencies",
    icon: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5l8-4.5M12 12v9"/>',
    kinds: ["dependency"],
    examples: [
      {
        name: "oss-c",
        deeds: [{ kind: "dependency", values: { points: 100, own: 0.5, weight: 3, total: 20 } }],
      },
      {
        name: "oss-d",
        deeds: [{ kind: "dependency", values: { points: 100, own: 0.5, weight: 1, total: 20 } }],
      },
    ],
  },
];

/** 評価する相手ごとの、スクリプトの組。 */
export const scriptGroups = [
  { target: "people", label: { ja: "人", en: "People" } },
  { target: "oss", label: { ja: "OSS", en: "OSS" } },
].map((group) => ({ ...group, scripts: siteScripts.filter(({ target }) => target === group.target) }));

/** 作業の種類を選んだときに、計算を試すところへ入れる量。GitHubの活動のほかは、結果の例から選ぶ。 */
export function startValues(kind: KindId): Values {
  if ((activityKinds as KindId[]).includes(kind)) return activityValues;
  if (kind === "share") return { commits: 120, pullRequests: 30, issues: 20, ossPoints: 500, activity: 4000 };
  return siteScripts
    .flatMap(({ examples }) => examples.flatMap(({ deeds }) => deeds))
    .find((deed) => deed.kind === kind)!.values;
}
