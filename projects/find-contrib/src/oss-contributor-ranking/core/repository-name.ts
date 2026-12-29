/**
 * GitHub以外のURLで公開されていて、GitHubのリポジトリ名が決まる形。
 * ownerは固定で、nameは一致した部分を使う。
 */
const mirrors = [
  { field: "name", pattern: /^golang\.org\/x\/([^/]+)/, owner: "golang" },
  { field: "repositoryUrl", pattern: /gitbox\.apache\.org\/repos\/asf(?:\/|\?p=)([^/?#;&]+?)\.git/, owner: "apache" },
] as const;

const githubUrl = /(?:^|\/\/|@)(?:www\.)?github\.com[/:]([^/?#]+)\/([^/?#]+?)(?:\.git)?(?=$|[/?#])/i;

/**
 * パッケージをGitHubのリポジトリに対応付け、小文字の owner/repo を返す。
 * 対応付けられなければnullを返す。
 * 上書きの一覧による対応付けは、fetch/packages.tsのapplyRepositoryOverridesで行う。
 * @see ../../../docs/specification/v0.2/main.ja.md 候補の取得
 */
export function resolveRepository(input: {
  name: string;
  repositoryUrl: string | null;
  fullName: string | null;
}): string | null {
  // full_nameはGitHub以外のリポジトリにも付くので、URLがgithub.comのときだけ使う。
  const github = input.repositoryUrl?.match(githubUrl);
  if (github && input.fullName) return input.fullName.toLowerCase();

  for (const { field, pattern, owner } of mirrors) {
    const repository = input[field]?.match(pattern)?.[1];
    if (repository) return `${owner}/${repository}`.toLowerCase();
  }

  const [, owner, repository] = github ?? [];
  return owner && repository ? `${owner}/${repository}`.toLowerCase() : null;
}
