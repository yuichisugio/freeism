/**
 * 外部サービスから取得するHTTPクライアント。
 * 1つのサービスにつき1つ作り、並行して動く取得で共有する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./client.test.ts
 */
import { CommandError } from "./command.ts";

const USER_AGENT = "find-contrib/0.3";
/** 1つのURLを試す回数と、制限が続いたら止める回数。 */
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 60_000;
/** 応答に待つ時間の指示がないときに、最初に待つ時間。 */
const FIRST_LIMIT_WAIT_MS = 60_000;
const LIMIT_STATUSES = [403, 429, 503];

export type Client = {
  /**
   * 本文を返す。
   * goneに含まれる状態コードならundefinedを返す。
   * goneの既定は[404]。
   */
  bytes(url: string, gone?: readonly number[]): Promise<Buffer | undefined>;
  json<T>(url: string, gone?: readonly number[]): Promise<T | undefined>;
  /** 応答のヘッダーも要るときに、本文と一緒に返す。 */
  page<T>(url: string): Promise<{ body: T; headers: Headers }>;
  /**
   * GraphQLの問い合わせを送り、dataを返す。
   * errorsが返ったら、読めなかったものとして取り直す。
   */
  graphql<T>(url: string, query: string, variables: Record<string, unknown>): Promise<T>;
  /** 本文に待つ指示があるサービスのために、次の通信まで、ms以上空ける。 */
  pause(ms: number): void;
};

/** 1つのURLを5回試しても読めなかった。 */
export class FetchError extends Error {}

/** 制限が5回続いた。 */
export class BlockedError extends CommandError {}

/** クライアントを作る。 */
export function createClient({
  requestsPerSecond,
  headers = () => ({}),
  resumeAt = () => undefined,
  stopReason = async () => undefined,
  fetch: send = fetch,
  now = Date.now,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  requestsPerSecond: number;
  /** URLごとに、付けるヘッダーを返す。 */
  headers?: (url: string) => Record<string, string>;
  /**
   * 応答のヘッダーから、次に送れる時刻（ミリ秒）を返す。
   * 回数が残っていればundefinedを返す。
   */
  resumeAt?: (headers: Headers) => number | undefined;
  /**
   * 失敗の応答から、取り直しても直らない理由を返す。
   * 取り直すものは、undefinedを返す。
   */
  stopReason?: (response: Response) => Promise<string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Client {
  // --------------------------------------------------
  // 通信の間隔と制限
  // --------------------------------------------------

  /** 次に送れる時刻（ミリ秒）。 */
  let nextAt = 0;
  /** 続いている制限の回数。 */
  let limitCount = 0;
  /**
   * 制限を数えて待ちを延ばした回数の通算。
   * 送ったあとに延びたかを見分ける。
   */
  let extensions = 0;

  const blocked = (url: string) =>
    new BlockedError(`制限の応答が${MAX_ATTEMPTS}回続いたため、止めます: ${url}`);

  /** 送れる時刻まで待って、次の時刻を1回分進める。 */
  async function waitForTurn(url: string) {
    for (;;) {
      if (limitCount >= MAX_ATTEMPTS) throw blocked(url);
      const wait = nextAt - now();
      if (wait <= 0) break;
      // 待つ間にほかの応答で時刻が延びることがあるため、起きたら確かめ直す。
      await sleep(wait);
    }
    nextAt = now() + 1000 / requestsPerSecond;
  }

  /**
   * 制限の応答を受けて、すべての通信を止める時刻を延ばす。
   * 続いた回数に応じて、応答の指示か1分から始めて待ちを倍にする。
   * 延ばす前に送った通信の応答は、同じ制限とみなして数えず、指示の時刻までだけ延ばす。
   */
  function noteLimit(sentExtensions: number, headers: Headers) {
    // 日付の形式の指示と0は、指示がないときと同じに扱う。
    const instructedWait = Number.parseInt(headers.get("retry-after") ?? "", 10) * 1000;
    if (sentExtensions === extensions) {
      limitCount++;
      extensions++;
      const wait = (instructedWait || FIRST_LIMIT_WAIT_MS) * 2 ** (limitCount - 1);
      nextAt = Math.max(nextAt, now() + wait);
    } else if (instructedWait) {
      nextAt = Math.max(nextAt, now() + instructedWait);
    }
  }

  /** 回数を使い切っていれば、回数が戻る時刻まで、すべての通信を止める。 */
  function noteQuota(responseHeaders: Headers) {
    const time = resumeAt(responseHeaders);
    if (time === undefined || time <= nextAt) return;
    nextAt = time;
    console.log(
      `回数の上限まで読んだため、${new Date(time).toLocaleTimeString("ja-JP")}まで待ちます`,
    );
  }

  // --------------------------------------------------
  // 取得と再試行
  // --------------------------------------------------

  /** 本文を読み終えるまでを1回として、成功するまで繰り返す。 */
  async function request<T>(
    url: string,
    gone: readonly number[],
    read: (response: Response) => Promise<T>,
    post: { method: "POST"; body: string } | undefined = undefined,
  ): Promise<T | undefined> {
    for (let attempt = 1; ; attempt++) {
      await waitForTurn(url);
      const sentExtensions = extensions;
      let reason: Error;
      let limited = false;
      try {
        const response = await send(url, {
          ...post,
          headers: {
            ...(post && { "Content-Type": "application/json" }),
            ...headers(url),
            "User-Agent": USER_AGENT,
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const isGone = gone.includes(response.status);
        noteQuota(response.headers);
        // 延ばす前に送った通信の成功は、制限が解けた印にしない。
        if ((isGone || response.ok) && sentExtensions === extensions) limitCount = 0;
        if (response.ok && !isGone) return await read(response);

        const stop = isGone ? undefined : await stopReason(response);
        // 読まない本文は、接続を空けるために捨てる。
        if (!response.bodyUsed) await response.body?.cancel();
        if (isGone) return undefined;
        if (stop !== undefined) throw new CommandError(stop);
        if (response.status === 401) {
          throw new CommandError(`トークンが正しくないため、止めます（状態コード 401）: ${url}`);
        }

        limited = LIMIT_STATUSES.includes(response.status);
        if (limited) noteLimit(sentExtensions, response.headers);
        reason = new Error(`状態コード ${response.status}`);
      } catch (error) {
        if (error instanceof CommandError) throw error;
        reason = error as Error;
      }

      if (attempt === MAX_ATTEMPTS) {
        if (limitCount >= MAX_ATTEMPTS) throw blocked(url);
        throw new FetchError(`${url} を取得できませんでした: ${reason.message}`, { cause: reason });
      }
      // 制限の待ちは、次に送る順番を待つときに行う。
      if (!limited) await sleep(1000 * 2 ** (attempt - 1));
    }
  }

  return {
    bytes: (url, gone = [404]) =>
      request(url, gone, async (response) => Buffer.from(await response.arrayBuffer())),
    json: <T>(url: string, gone: readonly number[] = [404]) =>
      request(url, gone, async (response) => (await response.json()) as T),
    page: async <T>(url: string) =>
      (await request(url, [], async (response) => ({
        body: (await response.json()) as T,
        headers: response.headers,
      })))!,
    graphql: async <T>(url: string, query: string, variables: Record<string, unknown>) => {
      const read = async (response: Response) => {
        const { data, errors } = (await response.json()) as {
          data: T;
          errors?: { message: string }[];
        };
        if (errors) throw new Error(errors.map(({ message }) => message).join("、"));
        return data;
      };
      const body = JSON.stringify({ query, variables });
      return (await request(url, [], read, { method: "POST", body }))!;
    },
    pause: (ms) => {
      nextAt = Math.max(nextAt, now() + ms);
    },
  };
}
