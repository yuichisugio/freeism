import { exports } from "cloudflare:workers";

/**
 * テストで使うPointsのorigin。
 * `cloudflare.config.ts`の`APP_ORIGIN`と同じ値にする。
 */
export const APP_ORIGIN = "http://localhost:3000";

/**
 * 要求を受け取るWorker。
 */
export interface TestWorker {
  fetch(request: Request): Promise<Response>;
}

/**
 * 1つのブラウザとして、Cookieと接続元IPを保ってPoints Workerへ要求を送る。
 */
export class TestBrowser {
  readonly #cookies = new Map<string, string>();

  /**
   * 送り先を指定しない場合は、テスト用の入口`worker-entry.ts`へ送る。
   */
  constructor(
    readonly ipAddress: string,
    readonly worker: TestWorker = exports.default,
  ) {}

  /**
   * Cookieと接続元IPを付けて要求を送り、応答のCookieを保存する。
   * リダイレクトは辿らずに、その応答を返す。
   */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("cf-connecting-ip", this.ipAddress);
    // ブラウザと同じく、GET以外の要求には要求元のoriginを付ける。
    // 他サイトからの要求を表すテストでは、指定したoriginを使う。
    if (init.method !== undefined && init.method !== "GET" && !headers.has("origin")) {
      headers.set("origin", APP_ORIGIN);
    }
    if (this.#cookies.size > 0) headers.set("cookie", this.cookieHeader());
    const response = await this.worker.fetch(
      new Request(new URL(path, APP_ORIGIN), { ...init, headers, redirect: "manual" }),
    );
    this.#saveCookies(response);
    return response;
  }

  /**
   * 保存したCookieを、要求の`Cookie`ヘッダーの値で返す。
   * サーバー専用の`auth.api.*`を、このブラウザの本人のセッションで呼ぶテストに使う。
   */
  cookieHeader(): string {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  /**
   * JSONの本文をPOSTで送る。
   */
  postJson(path: string, body: unknown): Promise<Response> {
    return this.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /**
   * 応答の`Set-Cookie`を保存し、期限切れにされたCookieを消す。
   */
  #saveCookies(response: Response): void {
    for (const setCookie of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = setCookie.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expired =
        value === "" ||
        attributes.some((attribute) => attribute.trim().toLowerCase() === "max-age=0");
      if (expired) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
}

let browserCount = 0;

/**
 * 接続元IPが重ならないブラウザを作る。
 * Better Authの回数制限は接続元IPと経路ごとに数えるため、ブラウザごとにIPを分ける。
 */
export function createTestBrowser(worker?: TestWorker): TestBrowser {
  browserCount += 1;
  return new TestBrowser(`203.0.113.${browserCount}`, worker);
}
