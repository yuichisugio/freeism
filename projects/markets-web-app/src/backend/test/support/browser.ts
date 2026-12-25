import { faker } from "@faker-js/faker";

import type { Auth } from "../../infrastructure/auth/auth.ts";

/** ログインか連携で開く、認証元と戻り先。 */
interface OAuthStart {
  provider: string;
  callbackURL: string;
  newUserCallbackURL?: string;
  errorCallbackURL?: string;
}

/**
 * 認証APIへ要求を送る、Cookieを持つブラウザの代わり。
 * 接続元IPをブラウザごとに変え、ほかのテストと回数制限の枠を分ける。
 */
export class TestBrowser {
  /**
   * Cookieの名前と値。
   * ホストごとに分けないため、originごとに別のブラウザを作る。
   */
  readonly #cookies = new Map<string, string>();
  readonly #auth: Auth;
  readonly #origin: string;
  readonly ip = faker.internet.ipv4();

  constructor(auth: Auth, origin: string) {
    this.#auth = auth;
    this.#origin = origin;
  }

  /** `/api/auth`の下の経路か、絶対URLへ要求を送り、応答のCookieを保存する。 */
  async fetch(pathOrUrl: string, { body, headers }: { body?: object; headers?: HeadersInit } = {}) {
    const requestHeaders = new Headers({
      "cf-connecting-ip": this.ip,
      "user-agent": "test-browser",
      origin: this.#origin,
      ...Object.fromEntries(new Headers(headers)),
    });
    if (this.#cookies.size > 0) {
      requestHeaders.set(
        "cookie",
        [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    if (body) requestHeaders.set("content-type", "application/json");
    const url = pathOrUrl.startsWith("/") ? `${this.#origin}/api/auth${pathOrUrl}` : pathOrUrl;
    const response = await this.#auth.handler(
      new Request(url, {
        method: body ? "POST" : "GET",
        headers: requestHeaders,
        body: body && JSON.stringify(body),
      }),
    );
    for (const cookie of response.headers.getSetCookie()) this.#saveCookie(cookie);
    return response;
  }

  /** 認証を始め、認証元の画面のURLを返す。 */
  async startOAuth(path: "/sign-in/social" | "/link-social", start: OAuthStart): Promise<URL> {
    const response = await this.fetch(path, { body: { ...start, disableRedirect: true } });
    const { url } = await response.json<{ url: string }>();
    return new URL(url);
  }

  /** 認証元の画面で同意した後の、コールバックを開く。 */
  async returnFromProvider(authorizationUrl: URL): Promise<Response> {
    const callback = new URL(authorizationUrl.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code", "authorization-code");
    callback.searchParams.set("state", authorizationUrl.searchParams.get("state")!);
    return this.fetch(callback.href);
  }

  /** ログインを始めて認証元から戻るまでを行い、最後の応答を返す。 */
  async signIn(start: OAuthStart): Promise<Response> {
    return this.returnFromProvider(await this.startOAuth("/sign-in/social", start));
  }

  /** 現在のセッションを返す。ログインしていなければ`null`を返す。 */
  async getSession() {
    const response = await this.fetch("/get-session");
    return response.json<Awaited<ReturnType<Auth["api"]["getSession"]>>>();
  }

  #saveCookie(cookie: string): void {
    const [pair = "", ...attributes] = cookie.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator);
    if (attributes.some((attribute) => attribute.trim().toLowerCase() === "max-age=0")) {
      this.#cookies.delete(name);
    } else {
      this.#cookies.set(name, pair.slice(separator + 1));
    }
  }
}
