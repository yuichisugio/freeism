import type { Profile } from "../core/accounts.ts";
import { requireBody, type Client } from "./client.ts";

const GRAPHQL_URL = "https://api.github.com/graphql";
/** 1回の問い合わせにまとめる件数。 */
const BATCH_SIZE = 75;

type GraphqlError = { type?: string; path?: (string | number)[]; message: string };

type GraphqlResponse<T> = { data?: Record<string, T | null>; errors?: GraphqlError[] };

/** GraphQLの変数の名前と値。 */
type Variables = Record<string, string>;

/** エラーを、失敗した対象の名前が分かる文にする。 */
function describeError({ type = "ERROR", path, message }: GraphqlError, keys: string[]): string {
  // pathの先頭は、問い合わせに付けた「n番号」の別名になる。
  const key = keys[Number(String(path?.[0]).slice(1))];
  return [type, key, message].filter(Boolean).join(" ");
}

/**
 * 1件ごとの問い合わせを75件ずつまとめて送り、keysの順に結果を返す。
 * 値は、文字列へ埋め込まずに変数で渡す。
 * allowsMissingがfalseなら、NOT_FOUNDもほかのエラーと同じように取り直す。
 */
async function queryEach<T>(
  client: Client,
  token: string,
  keys: string[],
  select: (key: string, index: number) => { selection: string; variables: Variables },
  allowsMissing: boolean,
): Promise<(T | null)[]> {
  const results: (T | null)[] = [];

  for (let start = 0; start < keys.length; start += BATCH_SIZE) {
    const batchKeys = keys.slice(start, start + BATCH_SIZE);
    const batch = batchKeys.map(select);
    const variables: Variables = Object.assign({}, ...batch.map((item) => item.variables));
    const parameters = Object.keys(variables).map((name) => `$${name}: String!`);
    const selections = batch.map(({ selection }, index) => `n${index}: ${selection}`);
    const query = `query(${parameters.join(", ")}) { ${selections.join(" ")} }`;

    const result = await client.json<GraphqlResponse<T>>(
      GRAPHQL_URL,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
      },
      // GraphQLは失敗しても200を返すので、本文で確かめる。
      ({ data, errors = [] }) => {
        const failures = errors.filter(({ type }) => !(allowsMissing && type === "NOT_FOUND"));
        if (failures.length > 0) {
          throw new Error(failures.map((failure) => describeError(failure, batchKeys)).join(" / "));
        }
        if (!data) throw new Error("dataがありません");
      },
    );
    const data = requireBody(GRAPHQL_URL, result).data!;
    results.push(...batch.map((_, index) => data[`n${index}`]!));
  }

  return results;
}

/**
 * owner/repoごとのスター数を取得する。
 * nullはGitHubにないことを表す。
 * @see ../../../docs/specification/v0.2/main.ja.md 水増しの除外
 * @see ./github.test.ts
 */
export async function fetchStars(
  client: Client,
  token: string,
  repositories: string[],
): Promise<Map<string, number | null>> {
  const results = await queryEach<{ stargazerCount: number }>(
    client,
    token,
    repositories,
    (repository, index) => {
      const [owner, name] = repository.split("/") as [string, string];
      return {
        selection: `repository(owner: $owner${index}, name: $name${index}) { stargazerCount }`,
        variables: { [`owner${index}`]: owner, [`name${index}`]: name },
      };
    },
    true,
  );

  return new Map(repositories.map((repository, index) => [repository, results[index]?.stargazerCount ?? null]));
}

/** repositoryOwnerの応答。 */
type Owner = { databaseId: number; name: string | null; bio?: string | null; description?: string | null };

/**
 * GitHub名ごとのプロフィールを取得する。
 * nullは、改名や削除で見つからないことを表す。
 * @see ../../../docs/specification/v0.2/main.ja.md 自動化アカウントの除外
 * @see ./github.test.ts
 */
export async function fetchProfiles(
  client: Client,
  token: string,
  logins: string[],
): Promise<Map<string, Profile>> {
  const results = await queryEach<Owner>(
    client,
    token,
    logins,
    (login, index) => ({
      selection:
        `repositoryOwner(login: $login${index}) { ` +
        "... on User { databaseId name bio } ... on Organization { databaseId name description } }",
      variables: { [`login${index}`]: login },
    }),
    // 見つからない名前はエラーなしのnullになるので、エラーはすべて失敗とする。
    false,
  );

  return new Map(
    logins.map((login, index) => {
      const owner = results[index];
      return [
        login,
        owner ? { id: owner.databaseId, name: owner.name, bio: owner.bio ?? owner.description ?? null } : null,
      ];
    }),
  );
}
