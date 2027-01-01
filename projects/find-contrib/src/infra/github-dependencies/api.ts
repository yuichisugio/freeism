/**
 * GitHubの依存関係の一覧を読む問い合わせと、応答の型。
 * ファイルの一覧を先に読み、依存は要るファイルの分だけを読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「スター数と依存」
 * @see https://docs.github.com/en/graphql/reference/dependency-graph
 * @see ./crawl.test.ts
 */
import type { Client } from "../common/client.ts";

export { clientOptions } from "../github/api.ts";

const API = "https://api.github.com/graphql";
/** 依存を、1回の問い合わせで読むファイルの数。多いと、GitHubが時間内に答えられない。 */
const MANIFEST_BATCH_SIZE = 10;

type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: T[] };

export type Manifest = { id: string; filename: string };

export type ManifestDependency = {
  packageName: string;
  packageManager: string;
  /** direct、transitive、unknownのどれか。 */
  relationship: string;
  repository: { nameWithOwner: string } | null;
};

const MANIFESTS = `
query Manifests($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    id
    nameWithOwner
    stargazerCount
    dependencyGraphManifests(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id filename }
    }
  }
}`;

const DEPENDENCIES = `
query Dependencies($ids: [ID!]!, $after: String) {
  nodes(ids: $ids) {
    ... on DependencyGraphManifest {
      id
      filename
      dependencies(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { packageName packageManager relationship repository { nameWithOwner } }
      }
    }
  }
}`;

type RepositoryResponse = {
  repository: {
    id: string;
    nameWithOwner: string;
    stargazerCount: number;
    dependencyGraphManifests: Page<Manifest>;
  } | null;
};

/**
 * リポジトリの今の名前、スター数と、依存を書いたファイルの一覧を返す。
 * 見つからなければundefinedを返す。
 */
export async function readRepository(
  client: Client,
  fullName: string,
): Promise<{ id: string; name: string; stars: number; manifests: Manifest[] } | undefined> {
  const [owner, name] = fullName.split("/");
  const manifests: Manifest[] = [];
  let after: string | null = null;
  for (;;) {
    const response: RepositoryResponse = await client.graphql<RepositoryResponse>(
      API,
      MANIFESTS,
      { owner, name, after },
      { ignore: ["NOT_FOUND", "FORBIDDEN"] },
    );
    const { repository } = response;
    if (!repository) return undefined;

    const { pageInfo, nodes } = repository.dependencyGraphManifests;
    manifests.push(...nodes);
    if (!pageInfo.hasNextPage) {
      const { id, nameWithOwner, stargazerCount } = repository;
      return { id, name: nameWithOwner, stars: stargazerCount, manifests };
    }
    after = pageInfo.endCursor;
  }
}

type DependenciesResponse = {
  nodes: { id: string; filename: string; dependencies: Page<ManifestDependency> }[];
};

/** ファイルに書かれた依存を、ファイルのパスと一緒に返す。 */
export async function readManifestDependencies(
  client: Client,
  manifests: Manifest[],
): Promise<(ManifestDependency & { path: string })[]> {
  const dependencies: (ManifestDependency & { path: string })[] = [];

  /** idsのファイルのafterからの依存を読み、続きのあるファイルは1つずつ読み進める。 */
  async function read(ids: string[], after: string | null) {
    const { nodes } = await client.graphql<DependenciesResponse>(API, DEPENDENCIES, { ids, after });
    for (const { id, filename, dependencies: page } of nodes) {
      dependencies.push(...page.nodes.map((node) => ({ ...node, path: filename })));
      if (page.pageInfo.hasNextPage) await read([id], page.pageInfo.endCursor);
    }
  }

  for (let start = 0; start < manifests.length; start += MANIFEST_BATCH_SIZE) {
    const batch = manifests.slice(start, start + MANIFEST_BATCH_SIZE);
    await read(
      batch.map(({ id }) => id),
      null,
    );
  }
  return dependencies;
}
