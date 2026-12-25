/**
 * 画面の文。
 * 日本語の形を型にして、英語の欠けを型検査で見つける。
 * 長い文はcontent/に置く。
 */
import type { Lists } from "./data.ts";

export type Locale = "ja" | "en";

const ja = {
  siteName: "OSS貢献ランキング",
  description: "OSSの貢献者を、公開データと1つの計算式で機械的に評価し、順位・内訳・計算方法を公開しています。",
  skipLink: "本文へ移動",
  mainNavigation: "主なページ",
  footerNavigation: "フッター",
  nav: { home: "順位", method: "計算方法", about: "無料主義との関係", privacy: "プライバシーポリシー" },
  /** もう一方の言語の名前。 */
  otherLanguage: "English",

  /** フッターの出典。 */
  source: {
    before: "データは",
    after: "を加工したもので、同じライセンスで公開します。",
    license: "CC BY-SA 4.0",
  },

  caveat: {
    text: "粗い機械的な評価です。人の価値を表すものではありません。",
    method: "計算方法",
    weaknesses: "既知の弱点",
  },
  result: {
    id: "版",
    ossCount: "対象のOSS",
    peopleCount: "点の付いた人",
    budget: "言語の配分",
    /** 件数に単位を付ける。 */
    oss: (count: string) => `${count}件`,
    people: (count: string) => `${count}人`,
    points: (points: string) => `${points}点`,
  },

  search: {
    label: "GitHub名",
    button: "調べる",
    note: "入力した名前は、サーバーへ送りません。",
  },

  home: {
    heading: "OSSの貢献者を、1つの計算式で並べる",
    lead: "OSSの点は、使われている数と開発の活動量で決め、コミット・PR・Issueの件数に応じて貢献者に配ります。順位と内訳と計算方法は、すべて見せます。",
    ranking: "全体の上位100人",
  },
  language: {
    navigation: "言語の切り替え",
    all: "全体",
    title: (label: string) => `${label}の順位`,
    ranking: "上位100人",
    oss: "対象のOSS",
    empty: "この版には、対象のOSSがありません。",
  },
  ranking: { language: "言語", rank: "順位", login: "GitHub名", points: "点" },
  oss: {
    repository: "OSS",
    points: "点",
    directDependents: "直接利用数",
    activity: "総活動量",
    stars: "スター",
    unassigned: "未割当",
    syncedAt: "集計元の更新日",
    partial: "コミットとIssueの片方だけを集計",
  },

  user: {
    title: "個人の結果",
    noscript: "個人の結果の表示には、JavaScriptが必要です。",
    loading: "読み込んでいます。",
    error: "結果を取得できませんでした。時間をおいて、ページを読み込み直してください。",
    missing: "対象のOSSでの活動が見つかりませんでした。考えられる理由は次のとおりです。",
    missingReasons: [
      "活動したOSSが、対象に入っていない",
      "コミットのメールアドレスがGitHubに登録されておらず、GitHub名と結び付かない",
      "依頼を受けて、非表示にしている",
      "自動化アカウントと判定されている",
    ],
    contributions: "OSSごとの内訳",
    formula: "OSSの点 × 本人の活動量 ÷ OSSの総活動量 = 得た点",
    commits: "コミット",
    pullRequests: "PR",
    issues: "Issue",
    share: "OSS内での割合",
    ossPoints: "OSSの点",
    activity: "OSSの総活動量",
    syncedAt: "集計元の更新日",
    report: "間違いを報告する",
    reportNote: "公開のIssueを作ります。",
    hide: "非表示を依頼する",
    hideNote: "公開のIssueには書かず、プライバシーポリシーの窓口へ送ってください。",
  },

  method: {
    title: "計算方法",
    contents: "目次",
    sections: {
      formula: "計算式",
      budgets: "言語の配分",
      targets: "対象のOSS",
      people: "貢献者の数え方",
      sources: "データ源",
      weaknesses: "既知の弱点",
      lists: "除外と統合の一覧",
      download: "データと再計算",
      proposals: "改善案の出し方",
    },
    budgets: {
      language: "言語",
      registry: "レジストリ",
      repositories: "リポジトリ数",
      budget: "配分（点）",
      ossCount: "対象のOSS",
      peopleCount: "点の付いた人",
    },
  },
  lists: {
    open: "先頭の100件を表示しています。",
    all: "全件のJSON",
    error: "一覧を取得できませんでした。",
    byOverride: "手動",
    names: {
      excluded: "水増しなどとして除外したもの",
      merged: "ほかのOSSに統合したもの",
      unmapped: "GitHubに対応付けられなかったパッケージ",
      unavailable: "貢献者データを取得できなかったOSS",
      partial: "コミットとIssueの片方だけを集計したOSS",
      automation: "除外した自動化アカウント",
    } satisfies Record<keyof Lists, string>,
    columns: {
      language: "言語",
      package: "パッケージ",
      repository: "リポジトリ",
      directDependents: "直接利用数",
      reason: "理由",
      into: "統合先",
      containment: "重なり",
      login: "GitHub名",
      activity: "活動量",
    },
    reasons: {
      "low-usage": "利用とスターが少ない",
      "implausible-usage": "利用数の釣り合いが不自然",
      "missing-repository": "リポジトリがない",
      override: "手動で除外",
    } satisfies Record<Lists["excluded"][number]["reason"], string>,
  },
  about: { title: "無料主義とこの評価の関係" },
  privacy: { title: "プライバシーポリシー" },
};

export type Messages = typeof ja;

const en: Messages = {
  siteName: "OSS Contributor Ranking",
  description:
    "A mechanical ranking of open source contributors, calculated from public data with a single formula. The ranks, breakdowns, and method are all public.",
  skipLink: "Skip to content",
  mainNavigation: "Main pages",
  footerNavigation: "Footer",
  nav: { home: "Ranking", method: "Method", about: "About", privacy: "Privacy policy" },
  otherLanguage: "日本語",

  source: {
    before: "The data is adapted from ",
    after: " and is available under the same license.",
    license: "CC BY-SA 4.0",
  },

  caveat: {
    text: "This is a rough, mechanical evaluation. It is not a measure of anyone’s worth.",
    method: "Method",
    weaknesses: "Known weaknesses",
  },
  result: {
    id: "Version",
    ossCount: "Projects",
    peopleCount: "People with points",
    budget: "Language budget",
    oss: (count) => count,
    people: (count) => count,
    points: (points) => `${points} points`,
  },

  search: {
    label: "GitHub username",
    button: "Look up",
    note: "The name you enter is not sent to the server.",
  },

  home: {
    heading: "Open source contributors, ranked by one formula",
    lead: "Each project earns points from how widely it is used and how active its development is, and those points are shared among contributors by their commits, pull requests, and issues. Every rank, breakdown, and calculation is shown.",
    ranking: "Top 100 overall",
  },
  language: {
    navigation: "Switch language",
    all: "Overall",
    title: (label) => `${label} ranking`,
    ranking: "Top 100",
    oss: "Projects included",
    empty: "This version includes no projects for this language.",
  },
  ranking: { language: "Language", rank: "Rank", login: "GitHub username", points: "Points" },
  oss: {
    repository: "Project",
    points: "Points",
    directDependents: "Direct dependents",
    activity: "Total activity",
    stars: "Stars",
    unassigned: "Unassigned",
    syncedAt: "Source updated",
    partial: "Only commits or only issues were counted",
  },

  user: {
    title: "Individual result",
    noscript: "JavaScript is required to show individual results.",
    loading: "Loading.",
    error: "The result could not be loaded. Please wait a moment and reload the page.",
    missing: "No activity was found in the projects included. Possible reasons:",
    missingReasons: [
      "The projects you worked on are not included",
      "The email address on your commits is not registered with GitHub, so they are not linked to a username",
      "The account is hidden on request",
      "The account was judged to be automated",
    ],
    contributions: "Breakdown by project",
    formula: "Project points × own activity ÷ total project activity = points received",
    commits: "Commits",
    pullRequests: "Pull requests",
    issues: "Issues",
    share: "Share of project",
    ossPoints: "Project points",
    activity: "Total project activity",
    syncedAt: "Source updated",
    report: "Report a mistake",
    reportNote: "This creates a public issue.",
    hide: "Ask to be hidden",
    hideNote: "Do not write this in a public issue. Send it to the contact in the privacy policy.",
  },

  method: {
    title: "Method",
    contents: "Contents",
    sections: {
      formula: "Formula",
      budgets: "Language budgets",
      targets: "Projects included",
      people: "How contributors are counted",
      sources: "Data sources",
      weaknesses: "Known weaknesses",
      lists: "Exclusions and merges",
      download: "Data and recalculation",
      proposals: "Proposing improvements",
    },
    budgets: {
      language: "Language",
      registry: "Registry",
      repositories: "Repositories",
      budget: "Budget (points)",
      ossCount: "Projects",
      peopleCount: "People with points",
    },
  },
  lists: {
    open: "Showing the first 100 entries.",
    all: "All entries (JSON)",
    error: "The list could not be loaded.",
    byOverride: "Manual",
    names: {
      excluded: "Excluded as inflated or for other reasons",
      merged: "Merged into another project",
      unmapped: "Packages not matched to GitHub",
      unavailable: "Projects whose contributor data was unavailable",
      partial: "Projects where only commits or only issues were counted",
      automation: "Excluded automated accounts",
    },
    columns: {
      language: "Language",
      package: "Package",
      repository: "Repository",
      directDependents: "Direct dependents",
      reason: "Reason",
      into: "Merged into",
      containment: "Overlap",
      login: "GitHub username",
      activity: "Activity",
    },
    reasons: {
      "low-usage": "Few dependents and stars",
      "implausible-usage": "Implausible usage counts",
      "missing-repository": "Repository not found",
      override: "Excluded manually",
    },
  },
  about: { title: "Freeism and this ranking" },
  privacy: { title: "Privacy policy" },
};

export const messages: Record<Locale, Messages> = { ja, en };
