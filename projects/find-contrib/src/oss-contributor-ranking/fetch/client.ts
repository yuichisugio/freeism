/**
 * 外部サービスから取得するHTTPクライアント。
 * 相手の上限を守り、取得の失敗と「データがない」を区別する。
 *
 * @see ../../../docs/specification/v0.2/main.ja.md 「取得の決まり」
 * @see ./client.test.ts
 */

const USER_AGENT = "oss-contributor-ranking/0.2";
const MAX_CONNECTIONS = 10;
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 60_000;
/** 残りがこの回数以下になったら、解除まで待つ。 */
const LOW_REMAINING = 20;

export type Result<T> = { status: 200; body: T } | { status: 404 };

export type Client = {
  json<T>(url: string, init?: RequestInit): Promise<Result<T>>;
  text(url: string): Promise<Result<string>>;
};

/**
 * クライアントを作る。
 * 同時接続の枠と上限の状態は、1つのクライアントの中で共有する。
 */
export function createClient({
  fetch: send = fetch,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  maxConnections = MAX_CONNECTIONS,
}: {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxConnections?: number;
} = {}): Client {
  // --------------------------------------------------
  // 上限の待ちと同時接続の枠
  // --------------------------------------------------

  /** ホストごとの、次に取得してよい時刻（ミリ秒）。 */
  const blockedUntil = new Map<string, number>();
  let active = 0;
  const queue: (() => void)[] = [];

  /** ホストへの取得を、指定の時刻まで止める。 */
  function block(host: string, until: number) {
    blockedUntil.set(host, Math.max(until, blockedUntil.get(host) ?? 0));
  }

  /** 同時接続の枠を返し、待っている取得があれば渡す。 */
  function release() {
    const next = queue.shift();
    if (next) next();
    else active--;
  }

  /**
   * ホストの待ちが終わるのを待ってから、同時接続の枠を取る。
   * 待つ間は枠を持たないので、別のホストの取得は止まらない。
   */
  async function acquire(host: string) {
    let waitedUntil = 0;
    /** まだ待っていない解除の時刻があれば返す。 */
    const pending = () => {
      const until = blockedUntil.get(host) ?? 0;
      return until > waitedUntil && until > now() ? until : undefined;
    };

    for (;;) {
      for (let until = pending(); until !== undefined; until = pending()) {
        await sleep(until - now());
        waitedUntil = until;
      }
      if (active < maxConnections) active++;
      else await new Promise<void>((resolve) => queue.push(resolve));
      // 枠の順番を待つ間に、ほかの応答で待ちが必要になることがある。
      if (pending() === undefined) return;
      release();
    }
  }

  // --------------------------------------------------
  // 取得と再試行
  // --------------------------------------------------

  /** 上限に達した応答のとき、取り直せる時刻（ミリ秒）を返す。 */
  function rateLimitedUntil({ status, headers }: Response, interval: number) {
    const retryAfter = headers.get("retry-after");
    const exhausted = headers.get("x-ratelimit-remaining") === "0";
    if (status !== 429 && !(status === 403 && (retryAfter !== null || exhausted))) return;

    if (retryAfter !== null) return now() + Number(retryAfter) * 1000;
    const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
    return reset > now() ? reset : now() + interval;
  }

  /** 応答の残り回数が少なければ、解除の時刻までホストを止める。 */
  function noteRemaining(host: string, headers: Headers) {
    const remaining = headers.get("x-ratelimit-remaining");
    const reset = headers.get("x-ratelimit-reset");
    if (remaining === null || reset === null || Number(remaining) > LOW_REMAINING) return;
    block(host, Number(reset) * 1000);
  }

  /**
   * 本文を読み終えるまでを1回の取得として、成功するまで繰り返す。
   * 投げる例外には、ヘッダーの値を含めない。
   */
  async function request<T>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Promise<Result<T>> {
    const { host } = new URL(url);
    const headers = new Headers(init.headers);
    headers.set("User-Agent", USER_AGENT);

    for (let attempt = 1; ; attempt++) {
      const interval = 1000 * 2 ** (attempt - 1);
      let reason: Error;
      let retryable = true;
      let delay = interval;

      await acquire(host);
      try {
        const response = await send(url, {
          ...init,
          headers,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const limitedUntil = rateLimitedUntil(response, interval);
        if (limitedUntil === undefined) noteRemaining(host, response.headers);
        else block(host, limitedUntil);

        if (response.ok) return { status: 200, body: await read(response) };

        // 読まない本文は、接続を空けるために捨てる。
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) return { status: 404 };

        reason = new Error(`状態コード ${response.status}`);
        retryable = limitedUntil !== undefined || response.status >= 500;
        // 上限の待ちは、次の試行で枠を取る前に行う。
        if (limitedUntil !== undefined) delay = 0;
      } catch (error) {
        reason = error as Error;
      } finally {
        release();
      }

      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw new Error(`${url} を取得できませんでした: ${reason.message}`, { cause: reason });
      }
      if (delay > 0) await sleep(delay);
    }
  }

  return {
    json: <T>(url: string, init: RequestInit = {}) =>
      request(url, init, (response) => response.json() as Promise<T>),
    text: (url) => request(url, {}, (response) => response.text()),
  };
}
