/**
 * テスト用の偽のGitHub。
 * 本物で確かめた形に合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import type { ManifestDependency } from "./api.ts";

export type FakeRepository = {
  /** 今の{owner}/{repo}。 */
  name: string;
  /** 名前を変える前の{owner}/{repo}。 */
  oldName?: string;
  stars: number;
  /** ファイルのパスと、書かれた依存。 */
  manifests: Record<string, ManifestDependency[]>;
};

/** 依存を1件作る。 */
export const dependency = (
  packageName: string,
  repository: string | null = null,
  changes: Partial<ManifestDependency> = {},
): ManifestDependency => ({
  packageName,
  packageManager: "NPM",
  relationship: "direct",
  repository: repository === null ? null : { nameWithOwner: repository },
  ...changes,
});

/** cursorの位置からsize件と、続きの位置を返す。 */
function page<T>(items: T[], cursor: string | null, size: number) {
  const end = Number(cursor ?? 0) + size;
  return {
    pageInfo: { hasNextPage: end < items.length, endCursor: String(end) },
    nodes: items.slice(Number(cursor ?? 0), end),
  };
}

/**
 * 偽のfetchと、受けた問い合わせの名前の記録を返す。
 * pageSizeは、1回で返すファイルと依存の数の上限。
 */
export function fakeGithub(
  repositories: FakeRepository[],
  pageSize = 100,
): { fetch: typeof fetch; requests: string[] } {
  const requests: string[] = [];
  /** ファイルのIDは、リポジトリの名前とパスを空白でつないだもの。 */
  const manifest = (id: string, after: string | null) => {
    const [name, filename] = id.split(" ") as [string, string];
    const found = repositories.find((repository) => repository.name === name)!;
    return {
      id,
      filename,
      dependencies: page(found.manifests[filename]!, after, pageSize),
    };
  };
  const answers: Record<string, (variables: any) => unknown> = {
    Manifests: ({ owner, name, after }) => {
      const asked = `${owner}/${name}`.toLowerCase();
      const found = repositories.find(
        (repository) =>
          repository.name.toLowerCase() === asked || repository.oldName?.toLowerCase() === asked,
      );
      if (!found) return { errors: [{ type: "NOT_FOUND", message: "Could not resolve" }] };
      const manifests = Object.keys(found.manifests).map((filename) => ({
        id: `${found.name} ${filename}`,
        filename,
      }));
      return {
        data: {
          repository: {
            id: `${found.name}-id`,
            nameWithOwner: found.name,
            stargazerCount: found.stars,
            dependencyGraphManifests: page(manifests, after, pageSize),
          },
        },
      };
    },
    Dependencies: ({ ids, after }) => ({
      data: { nodes: (ids as string[]).map((id) => manifest(id, after)) },
    }),
  };
  const send = async (_input: string | URL | Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(init!.body as string);
    const name = /query (\w+)/.exec(query)![1]!;
    requests.push(name);
    const answer = answers[name]!(variables) as object;
    return Response.json({ data: { repository: null }, ...answer });
  };
  return { fetch: send as typeof fetch, requests };
}
