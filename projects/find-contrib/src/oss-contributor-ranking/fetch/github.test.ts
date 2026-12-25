import { describe, expect, it } from "vite-plus/test";

import { fetchProfiles, fetchStars } from "./github.ts";
import { fakeClient, graphqlRequest, type GraphqlRequest } from "./testing.ts";

const missing = (index: number) => ({ type: "NOT_FOUND", path: [`n${index}`], message: "Could not resolve" });

describe("fetchStars", () => {
  it("75件ずつ変数で渡し、見つからないリポジトリだけをnullにする", async () => {
    const requests: GraphqlRequest[] = [];
    const authorizations: (string | null)[] = [];
    const { client, urls } = fakeClient((_url, init) => {
      const request = graphqlRequest(init);
      requests.push(request);
      authorizations.push(new Headers(init.headers).get("authorization"));
      if (requests.length === 2) return { data: { n0: null }, errors: [missing(0)] };
      return {
        data: Object.fromEntries(Array.from({ length: 75 }, (_, i) => [`n${i}`, { stargazerCount: i }])),
      };
    });
    const repositories = Array.from({ length: 76 }, (_, i) => `owner/repo-${i}`);

    const stars = await fetchStars(client, "test-token", repositories);

    expect(stars.size).toBe(76);
    expect(stars.get("owner/repo-0")).toBe(0);
    expect(stars.get("owner/repo-74")).toBe(74);
    expect(stars.get("owner/repo-75")).toBeNull();
    expect(requests.map(({ variables }) => Object.keys(variables).length)).toEqual([150, 2]);
    expect(requests[1]!.variables).toEqual({ owner0: "owner", name0: "repo-75" });
    expect(requests[0]!.query).not.toContain("repo-");
    expect(authorizations).toEqual(["Bearer test-token", "Bearer test-token"]);
    expect(urls).toEqual(["https://api.github.com/graphql", "https://api.github.com/graphql"]);
  });

  it("dataのない応答と、見つからない以外のエラーを取り直す", async () => {
    const responses = [
      { errors: [{ type: "RATE_LIMITED", message: "limit" }] },
      { data: { n0: null }, errors: [{ message: "Something went wrong" }] },
      { data: { n0: { stargazerCount: 5 } } },
    ];
    const { client } = fakeClient(() => responses.shift());

    expect(await fetchStars(client, "test-token", ["o/r"])).toEqual(new Map([["o/r", 5]]));
  });

  it("エラーが続けば、nullにせずに投げる。例外にトークンを含めない", async () => {
    const { client, urls } = fakeClient(() => ({ data: { n0: null }, errors: [{ message: "timeout" }] }));

    const error = await fetchStars(client, "test-token", ["o/r"]).catch((reason: Error) => reason);

    expect(error).toMatchObject({ message: expect.stringContaining("timeout") });
    expect(String(error)).not.toContain("test-token");
    expect(urls).toHaveLength(5);
  });

  it("例外に、失敗したリポジトリの名前とGitHubの理由を入れる", async () => {
    const { client } = fakeClient(() => ({
      data: { n0: { stargazerCount: 1 }, n1: null },
      errors: [{ type: "FORBIDDEN", path: ["n1"], message: "Repository access blocked" }],
    }));

    await expect(fetchStars(client, "test-token", ["o/ok", "o/blocked"])).rejects.toThrow(
      "FORBIDDEN o/blocked Repository access blocked",
    );
  });

  it("対象がなければ通信しない", async () => {
    const { client, urls } = fakeClient(() => undefined);

    expect(await fetchStars(client, "test-token", [])).toEqual(new Map());
    expect(urls).toEqual([]);
  });
});

describe("fetchProfiles", () => {
  it("利用者と組織のプロフィールを読み、エラーのないnullを見つからないとする", async () => {
    let request: GraphqlRequest | undefined;
    const { client } = fakeClient((_url, init) => {
      request = graphqlRequest(init);
      return {
        data: {
          n0: { databaseId: 1, name: "Alice", bio: "開発者" },
          n1: { databaseId: 2, name: "Org", description: "組織の説明" },
          n2: null,
        },
      };
    });

    expect(await fetchProfiles(client, "test-token", ["alice", "org", "gone"])).toEqual(
      new Map([
        ["alice", { id: 1, name: "Alice", bio: "開発者" }],
        ["org", { id: 2, name: "Org", bio: "組織の説明" }],
        ["gone", null],
      ]),
    );
    expect(request!.variables).toEqual({ login0: "alice", login1: "org", login2: "gone" });
    expect(request!.query).not.toContain("alice");
  });

  it("エラーのあるnullは、見つからないとみなさない", async () => {
    const { client } = fakeClient(() => ({ data: { n0: null }, errors: [missing(0)] }));

    await expect(fetchProfiles(client, "test-token", ["a"])).rejects.toThrow("NOT_FOUND a Could not resolve");
  });
});
