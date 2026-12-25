import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import {
  findLoginOwnerId,
  githubLogin,
  googleLogin,
  signInWith,
} from "../../test/support/oauth-login";
import { createTestBrowser } from "../../test/support/test-browser";

/**
 * 同じ確認を行う認証元と、そのアカウントの作り方。
 */
const providers = [
  ["Google", googleLogin],
  ["GitHub", githubLogin],
] as const;

/**
 * Google・GitHubのログインで、Points本人の作成と再ログインを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
describe("Google・GitHubの初回ログイン", () => {
  it.each(providers)(
    "%sのログインを始めると、認証元へ毎回アカウントの選択を求める",
    async (_, createLogin) => {
      const response = await createTestBrowser().postJson("/api/auth/sign-in/social", {
        provider: createLogin().provider,
        callbackURL: "/",
      });

      expect(response.status).toBe(200);
      const { url } = await response.json<{ url: string }>();
      expect(new URL(url).searchParams.get("prompt")).toBe("select_account");
    },
  );

  it.each(providers)(
    "%sの初回ログインで、仮ユーザー・代用メール・画像なしと追加列の初期値で本人を作る",
    async (_, createLogin) => {
      const login = createLogin();

      const response = await signInWith(createTestBrowser(), login);

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
      const user = await env.DB.prepare("SELECT * FROM user WHERE id = ?")
        .bind(await findLoginOwnerId(login))
        .first();
      expect(user).toMatchObject({
        id: expect.stringMatching(/^[\w-]{21}$/),
        name: "仮ユーザー",
        email: expect.stringMatching(/^[0-9a-f]{64}@users\.points\.invalid$/),
        email_verified: 0,
        image: null,
        role: "user",
        points_status: "ACTIVE",
        description: "",
        is_profile_public: 0,
        is_basic_info_public: 0,
        is_point_list_public: 0,
        is_point_packages_public: 0,
        is_connections_public: 0,
        is_history_public: 0,
      });
      // 認証元の実メールと名前は、どの列にも引き継がない。
      const storedValues = Object.values(user ?? {});
      expect(storedValues).not.toContain(login.profile.email);
      expect(storedValues).not.toContain(login.profile.name);
    },
  );

  it.each(providers)(
    "%sの初回ログインで、認証元のトークンを保存せず、セッションに接続元IPを保存する",
    async (_, createLogin) => {
      const login = createLogin();
      const browser = createTestBrowser();

      await signInWith(browser, login);

      const userId = await findLoginOwnerId(login);
      const account = await env.DB.prepare(
        "SELECT access_token, refresh_token, id_token, access_token_expires_at, refresh_token_expires_at, password FROM account WHERE user_id = ?",
      )
        .bind(userId)
        .first();
      expect(account).toEqual({
        access_token: null,
        refresh_token: null,
        id_token: null,
        access_token_expires_at: null,
        refresh_token_expires_at: null,
        password: null,
      });
      const session = await env.DB.prepare("SELECT ip_address FROM session WHERE user_id = ?")
        .bind(userId)
        .first();
      expect(session).toEqual({ ip_address: browser.ipAddress });
    },
  );

  it("セッションの取得では、Pointsの追加列を返さない", async () => {
    const browser = createTestBrowser();
    const login = googleLogin();
    await signInWith(browser, login);

    const response = await browser.fetch("/api/auth/get-session");

    expect(response.status).toBe(200);
    const { user } = await response.json<{ user: Record<string, unknown> }>();
    expect(user.id).toBe(await findLoginOwnerId(login));
    const pointsFields = Object.keys(user).filter((key) =>
      /^(pointsStatus|description|is\w+Public)$/.test(key),
    );
    expect(pointsFields).toEqual([]);
  });
});

describe("同じ認証元での再ログイン", () => {
  it("同じGoogleアカウントで再びログインすると、同じユーザーIDで本人の表示名を保つ", async () => {
    const login = googleLogin();
    await signInWith(createTestBrowser(), login);
    const userId = await findLoginOwnerId(login);
    await env.DB.prepare("UPDATE user SET name = ? WHERE id = ?")
      .bind("本人が付けた名前", userId)
      .run();

    const response = await signInWith(createTestBrowser(), {
      ...login,
      profile: { ...login.profile, name: "Googleで変えた名前", email: "changed@example.com" },
    });

    expect(response.status).toBe(302);
    expect(await findLoginOwnerId(login)).toBe(userId);
    const user = await env.DB.prepare("SELECT name FROM user WHERE id = ?").bind(userId).first();
    expect(user).toEqual({ name: "本人が付けた名前" });
  });

  it("同じ実メールを返すGoogleとGitHubは、別々の本人として登録する", async () => {
    const email = "same-person@example.com";
    const google = googleLogin({ email });
    const github = githubLogin({ email });

    await signInWith(createTestBrowser(), google);
    await signInWith(createTestBrowser(), github);

    expect(await findLoginOwnerId(github)).not.toBe(await findLoginOwnerId(google));
  });
});
