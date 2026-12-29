import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { UserResult } from "./data.ts";
import { fetchUser, loginFromHash } from "./user-lookup.ts";

describe("loginFromHash", () => {
  it.each([
    ["", ""],
    ["#DTolnay", "dtolnay"],
    ["#https%3A%2F%2Fgithub.com%2FDTolnay", "dtolnay"],
    // 復号できない文字列は、そのまま名前として扱う。
    ["#%", "%"],
    ["#dtolnay%E3", "dtolnay%e3"],
  ])("URLの %s から、名前 %s を取り出す", (hash, login) => {
    expect(loginFromHash(hash)).toBe(login);
  });
});

describe("fetchUser", () => {
  const user: UserResult = { login: "DTolnay", points: 1, rank: 1, byLanguage: {}, contributions: [] };
  afterEach(() => vi.unstubAllGlobals());

  /** 応答を差し替え、呼ばれた関数を返す。 */
  const respond = (response: Response) => {
    const fetchMock = vi.fn(async (_url: string) => response);
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("分割番号のファイルだけを取得し、URLにGitHub名を含めない", async () => {
    const fetchMock = respond(Response.json({ dtolnay: user }));

    expect(await fetchUser("@DTolnay")).toEqual(user);
    expect(fetchMock.mock.calls).toEqual([["/data/users/b34.json"]]);
  });

  it("ファイルにいない人は、見つからないとする", async () => {
    respond(Response.json({ someone: user }));
    expect(await fetchUser("dtolnay")).toBeNull();
  });

  it("取得の失敗は、見つからないと区別する", async () => {
    respond(new Response("", { status: 503 }));
    await expect(fetchUser("dtolnay")).rejects.toThrow("503");
  });
});
