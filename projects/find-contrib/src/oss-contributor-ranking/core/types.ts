/**
 * 言語。
 * レジストリで決まる。
 */
export type Language =
  | "javascript"
  | "python"
  | "java"
  | "dotnet"
  | "php"
  | "go"
  | "rust"
  | "ruby"
  | "dart"
  | "elixir";

// --------------------------------------------------
// 入力データ
// --------------------------------------------------

/**
 * レジストリのパッケージ。
 * repositoryがnullならGitHubに対応付けられない。
 * starsがnullならGitHubにないか、上書きにあるので引いていない。
 */
export type PackageRecord = {
  language: Language;
  name: string;
  repository: string | null;
  directDependents: number;
  dependentRepositories: number;
  stars: number | null;
};

/** 1人分の活動の件数。 */
export type ContributorCount = { login: string; commits: number; pullRequests: number; issues: number };

/**
 * 1リポジトリの貢献者データ。
 * どちらのstatusも404なら、貢献者は空になる。
 */
export type RepositoryActivity = {
  repository: string;
  commitStatus: 200 | 404;
  issueStatus: 200 | 404;
  commitsSyncedAt: string | null;
  issuesSyncedAt: string | null;
  contributors: ContributorCount[];
  /**
   * GitHub名のないコミット。
   * 表示名に[bot]を含むものはautomatedCommitsへ入れる。
   */
  anonymousCommits: number;
  automatedCommits: number;
  hidden: { commits: number; pullRequests: number; issues: number };
};

/** Goモジュールごとの直接・間接の利用数。 */
export type GoUsage = Record<string, { direct: number; indirect: number }>;

/** アカウントが自動化か人かの判定。 */
export type AccountVerdict = { login: string; id: number | null; verdict: "automation" | "human"; reason: string };

// --------------------------------------------------
// 上書き
// --------------------------------------------------

/**
 * 理由を付けた上書き。
 * repositoryとintoは小文字の owner/repo。
 */
export type Overrides = {
  automation: { login: string; reason: string }[];
  human: { login: string; reason: string }[];
  /**
   * 取得元のURLが空か誤っているパッケージの、リポジトリの対応付け。
   * packageは、取得元の名前と完全に一致させる。
   * 取得のときにだけ使う。
   */
  repositories: { language: Language; package: string; repository: string; reason: string }[];
  excludeRepositories: { language: Language; repository: string; reason: string }[];
  includeRepositories: { language: Language; repository: string; reason: string }[];
  merge: { language: Language; repository: string; into: string; reason: string }[];
  separate: { language: Language; repository: string; reason: string }[];
};
