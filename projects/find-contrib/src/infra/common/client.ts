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
/** 問い合わせが重くて、時間内に答えられなかったときの状態コード。 */
const HEAVY_STATUSES = [502, 504];

export type Client = {
  /**
   * 本文を返す。
   * goneに含まれる状態コードならundefinedを返す。
   * goneの既定は[404]。
   */
  bytes(url: string, gone?: readonly number[]): Promise<Buffer | undefined>;
  json<T>(url: string, gone?: readonly number[]): Promise<T | undefined>;
  /**
   * startバイト目から、endバイト目の手前までを返す。
   * 長さが足りなければ、読めなかったものとして取り直す。
   */
  range(url: string, start: number, end: number): Promise<ArrayBuffer>;
  /** 応答のヘッダーも要るときに、本文と一緒に返す。 */
  page<T>(url: string): Promise<{ body: T; headers: Headers }>;
  /**
   * GraphQLの問い合わせを送り、dataを返す。
   * errorsが返ったら、読めなかったものとして取り直す。
   * 制限を知らせるerrorsは、状態コードの403と同じに扱う。
   */
  graphql<T>(
    url: string,
    query: string,
    variables: Record<string, unknown>,
    options?: GraphqlOptions,
  ): Promise<T>;
  /** 本文に待つ指示があるサービスのために、次の通信まで、ms以上空ける。 */
  pause(ms: number): void;
};

export type GraphqlOptions = {
  /**
   * 許すerrorsの種類。
   * これだけが返ったら、読めた分のdataを返す。
   */
  ignore?: readonly string[];
  /** 重すぎて読めなければ、取り直さずにTooHeavyErrorを投げる。 */
  splittable?: boolean;
};

/** 1つのURLを5回試しても読めなかった。 */
export class FetchError extends Error {}

/**
 * 問い合わせが重すぎて、読めなかった。
 * 件数を減らせば、読めるかもしれない。
 */
export class TooHeavyError extends FetchError {}

/** 状態コードが200の応答の本文が、制限を知らせるものだった。 */
class LimitedError extends Error {}

/** 制限が5回続いた。 */
export class BlockedError extends CommandError {}

/**
 * GraphQLの応答からdataを取り出す。
 * errorsがあれば、その種類に合うエラーを投げる。
 */
async function readGraphql<T>(
  response: Response,
  ignore: readonly string[],
  splittable: boolean,
): Promise<T> {
  const { data, errors = [] } = (await response.json()) as {
    data: T;
    errors?: { type?: string; message: string }[];
  };
  const failures = errors.filter(({ type = "" }) => !ignore.includes(type));
  if (failures.length === 0) return data;

  const message = failures.map((failure) => failure.message).join("、");
  if (failures.some(({ type }) => type === "RATE_LIMITED") || /rate limit/i.test(message)) {
    throw new LimitedError(message);
  }
  // GitHubは、種類を付けずに、文だけで時間切れを知らせることがある。
  const isTooHeavy =
    failures.some(({ type }) => type === "RESOURCE_LIMITS_EXCEEDED") || /timeout/i.test(message);
  if (splittable && isTooHeavy) {
    throw new TooHeavyError(message);
  }
  throw new Error(message);
}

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
    {
      post,
      range,
      splittable = false,
    }: { post?: { method: "POST"; body: string }; range?: string; splittable?: boolean } = {},
  ): Promise<T | undefined> {
    for (let attempt = 1; ; attempt++) {
      await waitForTurn(url);
      const sentExtensions = extensions;
      let reason: Error;
      let limited = false;
      let responseHeaders = new Headers();
      /** 延ばす前に送った通信の成功は、制限が解けた印にしない。 */
      const noteSuccess = () => {
        if (sentExtensions === extensions) limitCount = 0;
      };
      try {
        const response = await send(url, {
          ...post,
          headers: {
            ...(post && { "Content-Type": "application/json" }),
            ...(range && { Range: range }),
            ...headers(url),
            "User-Agent": USER_AGENT,
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        responseHeaders = response.headers;
        const isGone = gone.includes(response.status);
        noteQuota(responseHeaders);
        if (response.ok && !isGone) {
          const result = await read(response);
          noteSuccess();
          return result;
        }

        const stop = isGone ? undefined : await stopReason(response);
        // 読まない本文は、接続を空けるために捨てる。
        if (!response.bodyUsed) await response.body?.cancel();
        if (isGone) {
          noteSuccess();
          return undefined;
        }
        if (splittable && HEAVY_STATUSES.includes(response.status)) {
          throw new TooHeavyError(`状態コード ${response.status}`);
        }
        if (stop !== undefined) throw new CommandError(stop);
        if (response.status === 401) {
          throw new CommandError(`トークンが正しくないため、止めます（状態コード 401）: ${url}`);
        }

        limited = LIMIT_STATUSES.includes(response.status);
        reason = new Error(`状態コード ${response.status}`);
      } catch (error) {
        if (error instanceof CommandError || error instanceof TooHeavyError) throw error;
        limited = error instanceof LimitedError;
        reason = error as Error;
      }
      if (limited) noteLimit(sentExtensions, responseHeaders);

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
    range: async (url, start, end) =>
      (await request(
        url,
        [],
        async (response) => {
          const body = await response.arrayBuffer();
          if (body.byteLength !== end - start) throw new Error("本文の長さが、指定と違います");
          return body;
        },
        { range: `bytes=${start}-${end - 1}` },
      ))!,
    page: async <T>(url: string) =>
      (await request(url, [], async (response) => ({
        body: (await response.json()) as T,
        headers: response.headers,
      })))!,
    graphql: async <T>(
      url: string,
      query: string,
      variables: Record<string, unknown>,
      { ignore = [], splittable = false }: GraphqlOptions = {},
    ) => {
      const post = { method: "POST", body: JSON.stringify({ query, variables }) } as const;
      const read = (response: Response) => readGraphql<T>(response, ignore, splittable);
      return (await request(url, [], read, { post, splittable }))!;
    },
    pause: (ms) => {
      nextAt = Math.max(nextAt, now() + ms);
    },
  };
}
