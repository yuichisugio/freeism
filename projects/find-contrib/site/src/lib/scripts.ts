/**
 * サイトに載せるスクリプトの一覧。
 * 名前と使い方は各フォルダのscript.jsonから読み、ここにはサイトだけで使うものを書く。
 * @see ../../../docs/specification/v0.2/scripts-and-site.ja.md script.json
 * @see ./scripts.test.ts
 */
import articleWriter from "../../../src/article-writer-contrib/script.json" with { type: "json" };
import dependencies from "../../../src/dependencies-oss-contrib/script.json" with { type: "json" };
import githubDeveloper from "../../../src/github-developer-contrib/script.json" with { type: "json" };
import githubOss from "../../../src/github-oss-contrib/script.json" with { type: "json" };
import contributorRanking from "../../../src/oss-contributor-ranking/script.json" with { type: "json" };
import type { KindId, Values } from "./kinds.ts";
import type { Text } from "./locale.ts";

/** src/{フォルダ}/script.jsonの形。 */
export interface Script {
  /** 算出か発見。サイトには算出だけを載せる。 */
  kind: "score" | "find";
  target: "people" | "oss";
  name: Text;
  /** 一覧に出す、使う記録。 */
  summary: Text;
  /** 評価軸の名前。発見のスクリプトにはない。 */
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

/** 読み込んだJSONを、script.jsonの形として扱う。 */
const load = (script: unknown) => script as Script;

/** 一覧に並べる順の、サイトに載せるスクリプト。 */
export const siteScripts: SiteScript[] = [
  {
    ...load(githubDeveloper),
    folder: "github-developer-contrib",
    icon: '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 7.5v9M18 10.5c0 4-6 3-11 6.5"/>',
    kinds: ["commit", "pull", "review", "issue", "star", "sponsor"],
    examples: [
      {
        name: "bob",
        deeds: [
          { kind: "issue", values: { letters: 200, good: 5, state: "CLOSED_COMPLETED", day: 240 } },
          { kind: "review", values: { letters: 100, lines: 20, good: 1, wait: 1, day: 251 } },
        ],
      },
      {
        name: "alice",
        deeds: [
          { kind: "commit", values: { letters: 40, lines: 30, day: 249 } },
          { kind: "pull", values: { letters: 60, good: 3, day: 250 } },
        ],
      },
      { name: "carol", deeds: [{ kind: "star", values: { day: 260 } }] },
    ],
  },
  {
    ...load(articleWriter),
    folder: "article-writer-contrib",
    icon: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5"/>',
    kinds: ["article"],
    examples: [
      {
        name: "alice",
        deeds: [
          { kind: "article", values: { likes: 10, marks: 4, letters: 3000, day: 250 } },
          { kind: "article", values: { likes: 4, marks: 2, letters: 1200, day: 256 } },
        ],
      },
      {
        name: "erin",
        deeds: [{ kind: "article", values: { likes: 6, marks: 3, letters: 5000, day: 245 } }],
      },
    ],
  },
  {
    ...load(contributorRanking),
    folder: RANKING_FOLDER,
    icon: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17c-5-5-5-12 0-17"/>',
    kinds: ["share"],
    examples: [],
  },
  {
    ...load(dependencies),
    folder: "dependencies-oss-contrib",
    icon: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5l8-4.5M12 12v9"/>',
    kinds: ["rated"],
    examples: [
      {
        name: "oss-a",
        deeds: [{ kind: "rated", values: { timeResources: 5, security: 3, documentation: 4 } }],
      },
      {
        name: "oss-b",
        deeds: [{ kind: "rated", values: { timeResources: 3, security: 3, documentation: 3 } }],
      },
    ],
  },
  {
    ...load(githubOss),
    folder: "github-oss-contrib",
    icon: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5l4.5-4.5M4 20h16"/>',
    kinds: ["used"],
    examples: [
      { name: "oss-a", deeds: [{ kind: "used", values: { npm: 50_000, stars: 1200 } }] },
      { name: "oss-b", deeds: [{ kind: "used", values: { npm: 21_000, stars: 9000 } }] },
    ],
  },
];

/** 評価する相手ごとの、スクリプトの組。 */
export const scriptGroups = [
  { target: "people", label: { ja: "人", en: "People" } },
  { target: "oss", label: { ja: "OSS", en: "OSS" } },
].map((group) => ({ ...group, scripts: siteScripts.filter(({ target }) => target === group.target) }));

/**
 * 作業の種類を選んだときに、計算を試すところへ入れる量。
 * 例のない種類は、作られてからの日数だけを使うものなので、決まった日数にする。
 */
export function startValues(kind: KindId): Values {
  if (kind === "share") return { commits: 120, pullRequests: 30, issues: 20, ossPoints: 500, activity: 4000 };
  const example = siteScripts
    .flatMap(({ examples }) => examples.flatMap(({ deeds }) => deeds))
    .find((deed) => deed.kind === kind);

  return example?.values ?? { day: 260 };
}
