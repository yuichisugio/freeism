import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";

import { APP_ORIGIN } from "./test/support/test-browser";
import { createRequestHandler } from "./request-routing";

/**
 * テストで使うBASIC認証の資格情報。
 */
const BASIC_CREDENTIALS = { BASIC_AUTH_USERNAME: "tester", BASIC_AUTH_PASSWORD: "test-password" };

/**
 * 静的ファイルとして`/terms`だけを持つ`ASSETS`を作る。
 * `/terms.html`は、`html_handling`の`ASSETS`と同じく`/terms`へ307で転送する。
 * ほかの要求は、静的ファイルが無い場合の`ASSETS`と同じく404を返す。
 */
function createAssets() {
  return {
    fetch: vi.fn(async (request: Request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/terms") return new Response("static terms", { status: 200 });
      if (pathname === "/terms.html") {
        return new Response(null, { status: 307, headers: { location: "/terms" } });
      }
      return new Response("Not Found", { status: 404 });
    }),
  };
}

/**
 * 画面の要求の振り分けを組み立て、指定した環境で要求を送る。
 * 画面の描画は、TanStack Startの代わりに経路を返す。
 */
async function send(
  path: string,
  { vars = {}, headers = {} }: { vars?: Partial<Env>; headers?: Record<string, string> } = {},
) {
  const assets = createAssets();
  const renderScreen = vi.fn(
    async (request: Request) => new Response(`rendered ${new URL(request.url).pathname}`),
  );
  const handle = createRequestHandler(renderScreen);
  const response = await handle(
    new Request(new URL(path, APP_ORIGIN), { headers }),
    { ...env, ...vars, ASSETS: assets as unknown as Fetcher },
    createExecutionContext(),
  );
  return { response, assets, renderScreen };
}

/**
 * BASIC認証の`Authorization`ヘッダーを作る。
 */
function basicAuthorization(username: string, password: string) {
  return { authorization: `Basic ${btoa(`${username}:${password}`)}` };
}

/**
 * Workerの配信入口の、APIと画面・静的ファイルの振り分けと、stagingとPRプレビューのBASIC認証を確かめる。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 */
describe("配信入口の振り分けとBASIC認証", () => {
  const staging = { APP_ENV: "staging", ...BASIC_CREDENTIALS } as const;

  it("stagingで資格情報のない画面の要求は、401と認証の要求を返し、静的ファイルを読まない", async () => {
    const { response, assets, renderScreen } = await send("/terms", { vars: staging });

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Basic /);
    expect(assets.fetch).not.toHaveBeenCalled();
    expect(renderScreen).not.toHaveBeenCalled();
  });

  it("stagingで資格情報の違う画面の要求は、401を返す", async () => {
    const { response } = await send("/terms", {
      vars: staging,
      headers: basicAuthorization("tester", "wrong-password"),
    });

    expect(response.status).toBe(401);
  });

  it("stagingで資格情報の正しい画面の要求は、静的ファイルを返す", async () => {
    const { response } = await send("/terms", {
      vars: staging,
      headers: basicAuthorization("tester", "test-password"),
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("static terms");
  });

  it("静的ファイルが無い画面の要求は、TanStack Startで描画する", async () => {
    const { response, renderScreen } = await send("/home", {
      vars: staging,
      headers: basicAuthorization("tester", "test-password"),
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("rendered /home");
    expect(renderScreen).toHaveBeenCalledOnce();
  });

  it("静的配信の転送は、描画せずにそのまま返す", async () => {
    const { response, renderScreen } = await send("/terms.html", {
      vars: staging,
      headers: basicAuthorization("tester", "test-password"),
    });

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/terms");
    expect(renderScreen).not.toHaveBeenCalled();
  });

  it("BASIC認証のsecretが未設定のstagingは、資格情報なしで画面を返す", async () => {
    const { response } = await send("/terms", {
      vars: { APP_ENV: "staging", BASIC_AUTH_USERNAME: "", BASIC_AUTH_PASSWORD: "" },
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("static terms");
  });

  it.each(["local", "production"] as const)(
    "%sはsecretがあってもBASIC認証を求めない",
    async (appEnv) => {
      const { response } = await send("/terms", {
        vars: { APP_ENV: appEnv, ...BASIC_CREDENTIALS },
      });

      expect(response.status).toBe(200);
    },
  );

  it.each([
    ["Points独自API", "/api/unknown", 404],
    ["Better Authの公開鍵", "/api/auth/jwks", 200],
    ["認可サーバーのメタデータ", "/.well-known/oauth-authorization-server", 200],
  ])("stagingでも%sは、BASIC認証を求めずHonoアプリで処理する", async (_, path, status) => {
    const { response, assets } = await send(path, { vars: staging });

    expect(response.status).toBe(status);
    expect(response.headers.get("x-request-id")).toMatch(/^req_/);
    expect(assets.fetch).not.toHaveBeenCalled();
  });
});
