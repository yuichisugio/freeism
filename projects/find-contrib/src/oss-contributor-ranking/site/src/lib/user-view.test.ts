import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { UserResult } from "./data.ts";
import { describeCalculation, fetchUser, loginFromHash } from "./user-view.ts";

const contribution = { ossPoints: 571.43, commits: 8, pullRequests: 1, issues: 2, activity: 16, points: 357.14 };
const weights = { commit: 1, pullRequest: 1, issue: 0.5 };

describe("describeCalculation", () => {
  it("計算式への当てはめを、数値で示す", () => {
    expect(describeCalculation(contribution, weights)).toBe("571.43 × (8×1 + 1×1 + 2×0.5) ÷ 16 = 357.14");
  });

  it("計算式の版の重みを使う", () => {
    expect(describeCalculation(contribution, { commit: 2, pullRequest: 3, issue: 0.25 })).toBe(
      "571.43 × (8×2 + 1×3 + 2×0.25) ÷ 16 = 357.14",
    );
  });

  it("大きな数は桁を区切り、0.01未満の点は0にせずに示す", () => {
    expect(
      describeCalculation(
        { ossPoints: 1234.5, commits: 0, pullRequests: 0, issues: 1, activity: 181234.5, points: 0.003406 },
        weights,
      ),
    ).toBe("1,234.50 × (0×1 + 0×1 + 1×0.5) ÷ 181,234.5 = 0.0034");
  });
});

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
