import type { Locale } from "../lib/messages.ts";

/**
 * 既知の弱点。
 * 数値は、2026-12-25に各言語100件のOSSで行った試算のもの。
 * @see ../../../../../docs/specification/v0.2/main.ja.md 既知の弱点
 */
export const weaknesses = {
  splitMerging: {
    ja: {
      title: "分割配布の統合が強すぎる",
      body: "SymfonyとLaravelは31件と15件の部品を1つのOSSとして数えるため、貢献者の点が低く出る。Symfonyの中心的な貢献者の1人は、統合などの変更の前後で、PHPの1位から18位に下がった。",
    },
    en: {
      title: "Merging of split packages is too strong",
      body: "Symfony and Laravel count 31 and 15 components as one project each, so their contributors score low. One core Symfony contributor fell from 1st to 18th in PHP after merging and other changes were introduced.",
    },
  },
  formulaChoice: {
    ja: {
      title: "順位が計算式の選び方に左右される",
      body: "総活動量の指数を0または0.5にすると、全体の上位100人のうち15人または23人が入れ替わる。どれが正しいかは、データだけでは決められない。",
    },
    en: {
      title: "Ranks depend on the choice of formula",
      body: "Changing the exponent on total activity to 0 or 0.5 replaces 15 or 23 of the top 100 people overall. The data alone cannot tell which choice is right.",
    },
  },
  inflation: {
    ja: {
      title: "水増しの基準が後追いである",
      body: "見つかった例に合わせた基準のため、スターや利用数も偽装されると通る。スターの多い他人のリポジトリを名乗るパッケージは検出できず、そのリポジトリの点が実際より高くなる。",
    },
    en: {
      title: "Inflation rules only follow known cases",
      body: "The rules were fitted to cases already found, so packages with faked stars and usage pass. A package that claims someone else’s popular repository is not detected, and that repository scores higher than it should.",
    },
  },
  nonCode: {
    ja: {
      title: "コード以外の貢献がほとんど反映されない",
      body: "コミットのない人は67%いるが、点は全体の7%にとどまる。レビュー、翻訳、記事、サポート、設計の議論は数えない。",
    },
    en: {
      title: "Contributions other than code barely count",
      body: "People without commits make up 67% of everyone but receive only 7% of the points. Reviews, translations, articles, support, and design discussions are not counted.",
    },
  },
  countsOnly: {
    ja: {
      title: "件数だけを見て、中身を見ない",
      body: "細かく分けたコミットが有利になる。PRとその中のコミットを両方数えるため、マージ方法でも点が変わる。",
    },
    en: {
      title: "Only counts are used, not content",
      body: "Splitting work into small commits is an advantage. A pull request and the commits in it are both counted, so the merge method also changes the points.",
    },
  },
  allTime: {
    ja: {
      title: "古くからの貢献が有利である",
      body: "全期間の累計のため、最近の貢献者や、今の保守者が低く出ることがある。",
    },
    en: {
      title: "Long-standing contributions are favored",
      body: "Counts cover all time, so recent contributors and current maintainers can score low.",
    },
  },
  coverage: {
    ja: {
      title: "対象に入らないOSSがある",
      body: "C、C++、Swiftなどの言語、Linuxのようにパッケージとして配布されないOSS、GitHub以外で開発されるOSSは入らない。取得元にGitHubのURLがなく、上書きの一覧でも補っていないOSSも入らない。",
    },
    en: {
      title: "Some open source is not covered",
      body: "Languages such as C, C++, and Swift, projects that are not distributed as packages such as Linux, and projects developed outside GitHub are not included. Projects whose source data has no GitHub URL are also missing unless they were added through the list of overrides.",
    },
  },
  smallTeams: {
    ja: {
      title: "少人数で広く使われるOSSが有利である",
      body: "総活動量の補正をしても、小さなOSSを1人で作った人の点が高くなりやすい。",
    },
    en: {
      title: "Small teams with widely used projects are favored",
      body: "Even with the adjustment for total activity, a person who built a small project alone tends to score high.",
    },
  },
  movedProjects: {
    ja: {
      title: "開発を引っ越したOSSの点が偏る",
      body: "引っ越す前のリポジトリに集計元の活動が少ししか残っていないと、残った少数の人に点が集中する。見つけたものは、引っ越し先に統合する。",
    },
    en: {
      title: "Points are skewed for projects that moved",
      body: "When the source data keeps only a little activity for the repository a project moved from, the points concentrate on the few people who remain. Cases we find are merged into the new repository.",
    },
  },
  unlinked: {
    ja: {
      title: "本人に結び付かない活動がある",
      body: "点の5.8%が未割当になる。複数のアカウントを使う人の点は合算されない。",
    },
    en: {
      title: "Some activity is not linked to a person",
      body: "5.8% of the points are unassigned. Points of people who use several accounts are not added together.",
    },
  },
  automation: {
    ja: {
      title: "自動化アカウントの判定に誤りがある",
      body: "プロフィールの書き方で判定するため、機械を人とみなすこと、人を機械とみなすことがある。",
    },
    en: {
      title: "Detection of automated accounts makes mistakes",
      body: "The judgment relies on how profiles are written, so a machine can be taken for a person, and a person for a machine.",
    },
  },
  goEstimate: {
    ja: {
      title: "Goの利用数は推定である",
      body: "標本から直接利用の割合を推定するため、利用の少ないパッケージほど誤差が大きい。",
    },
    en: {
      title: "Go usage is an estimate",
      body: "The share of direct use is estimated from a sample, so the error is larger for less used packages.",
    },
  },
  languageBudgets: {
    ja: {
      title: "言語の配分は規模の目安にすぎない",
      body: "リポジトリ数の平方根は、言語ごとの貢献の大きさを直接測ったものではない。",
    },
    en: {
      title: "Language budgets are only a rough guide to size",
      body: "The square root of the number of repositories does not directly measure how much each language community contributes.",
    },
  },
} satisfies Record<string, Record<Locale, { title: string; body: string }>>;
