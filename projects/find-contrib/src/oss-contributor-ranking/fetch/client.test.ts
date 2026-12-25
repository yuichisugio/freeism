import { describe, expect, it } from "vite-plus/test";

import { createClient } from "./client.ts";

const url = "https://packages.ecosyste.ms/api/v1/registries";
const otherHostUrl = "https://proxy.golang.org/example/@v/v1.0.0.mod";

/**
 * 現在時刻を1000秒に固定したクライアントを作る。
 * responsesは呼び出し順に返し、足りない分は最後の要素を使う。
 * eventsには、通信したURLと待った時間を起きた順に記録する。
 */
function setup(responses: (() => Response)[], maxConnections?: number) {
  const events: (string | number)[] = [];
  const inits: RequestInit[] = [];
  const client = createClient({
    fetch: async (input, init) => {
      events.push(String(input));
      inits.push(init!);
      return responses[Math.min(inits.length, responses.length) - 1]!();
    },
    sleep: async (ms) => {
      events.push(ms);
    },
    now: () => 1_000_000,
    maxConnections,
  });
  return { client, events, inits };
}

/** 応答を1回分作る。 */
function reply(body: string, status = 200, headers: Record<string, string> = {}) {
  return () => new Response(body, { status, headers });
}

const ok = reply('{"a":1}');
const sleeps = (events: (string | number)[]) => events.filter((event) => typeof event === "number");

// --------------------------------------------------
// 応答の扱い
// --------------------------------------------------

describe("応答の扱い", () => {
  it("壊れたJSONを取り直す", async () => {
    const { client, events } = setup([reply('{"a":'), ok]);

    expect(await client.json(url)).toEqual({ status: 200, body: { a: 1 } });
    expect(events).toEqual([url, 1000, url]);
  });

  it("本文の確認で例外を投げたら取り直す", async () => {
    const { client, events } = setup([reply('{"errors":[]}'), ok]);

    const result = await client.json<{ a?: number }>(url, {}, ({ a }) => {
      if (a === undefined) throw new Error("aがない");
    });

    expect(result).toEqual({ status: 200, body: { a: 1 } });
    expect(events).toEqual([url, 1000, url]);
  });

  it("本文の読み取りに失敗したら取り直す", async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("terminated"));
          },
        }),
      );
    const { client, events } = setup([broken, reply("module example")]);

    expect(await client.text(url)).toEqual({ status: 200, body: "module example" });
    expect(events).toEqual([url, 1000, url]);
  });

  it.each([404, 410])("%iは再試行せず、404として返す", async (status) => {
    const { client, events } = setup([reply("", status)]);

    expect(await client.json(url)).toEqual({ status: 404 });
    expect(events).toEqual([url]);
  });

  it.each([400, 401, 403, 422])("%iは再試行せず、URLと状態コードを付けて投げる", async (status) => {
    const { client, events } = setup([reply("", status)]);

    await expect(client.json(url)).rejects.toThrow(
      `${url} を取得できませんでした: 状態コード ${status}`,
    );
    expect(events).toEqual([url]);
  });

  it("5回とも失敗したら、URLと理由を付けて投げる", async () => {
    const failure = new TypeError("fetch failed");
    const { client, events } = setup([
      () => {
        throw failure;
      },
    ]);

    const error = await client.text(url).catch((reason: Error) => reason);

    expect(error).toMatchObject({ message: expect.stringContaining(url), cause: failure });
    expect(events).toEqual([url, 1000, url, 2000, url, 4000, url, 8000, url]);
  });

  it("User-Agentを加え、initはそのまま渡す", async () => {
    const { client, inits } = setup([ok]);

    await client.json(url, {
      method: "POST",
      headers: { Authorization: "Bearer test-token" },
      body: "{}",
    });

    expect(inits[0]).toMatchObject({ method: "POST", body: "{}" });
    expect(Object.fromEntries(new Headers(inits[0]!.headers))).toEqual({
      authorization: "Bearer test-token",
      "user-agent": "oss-contributor-ranking/0.2",
    });
    expect(inits[0]!.signal).toBeInstanceOf(AbortSignal);
  });
});

// --------------------------------------------------
// 上限の待ち
// --------------------------------------------------

describe("上限の待ち", () => {
  const low = reply("{}", 200, { "x-ratelimit-remaining": "20", "x-ratelimit-reset": "1060" });

  it("残りが少なければ、解除の時刻まで次の取得を待つ", async () => {
    const { client, events } = setup([low, ok]);

    await client.json(url);
    await client.json(url);

    expect(events).toEqual([url, 60_000, url]);
  });

  it("残りが21以上なら待たない", async () => {
    const enough = reply("{}", 200, { "x-ratelimit-remaining": "21", "x-ratelimit-reset": "1060" });
    const { client, events } = setup([enough]);

    await client.json(url);
    await client.json(url);

    expect(events).toEqual([url, url]);
  });

  it("枠の順番を待つ間に残りが減ったら、解除まで待ってから取得する", async () => {
    const { client, events } = setup([low, ok], 1);

    await Promise.all([client.json(url), client.json(url)]);

    expect(events).toEqual([url, 60_000, url]);
  });

  it.each([
    ["retry-afterの秒数", 429, { "retry-after": "5", "x-ratelimit-reset": "1060" }, 5000],
    ["retry-afterがなければ解除の時刻まで", 429, { "x-ratelimit-reset": "1060" }, 60_000],
    ["どちらもなければ通常の間隔", 429, {}, 1000],
    [
      "retry-afterが日付なら解除の時刻まで",
      429,
      { "retry-after": "Fri, 25 Dec 2026 00:00:00 GMT", "x-ratelimit-reset": "1060" },
      60_000,
    ],
    [
      "retry-afterが日付で解除の時刻もなければ通常の間隔",
      429,
      { "retry-after": "Fri, 25 Dec 2026 00:00:00 GMT" },
      1000,
    ],
    ["retry-after付きの403", 403, { "retry-after": "5" }, 5000],
    ["残りが0の403", 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1060" }, 60_000],
  ])("%s待って取り直す", async (_name, status, headers, wait) => {
    const { client, events } = setup([reply("", status, headers), ok]);

    expect(await client.json(url)).toEqual({ status: 200, body: { a: 1 } });
    expect(events).toEqual([url, wait, url]);
  });

  it("429が5回続いたら投げる", async () => {
    const { client, events } = setup([reply("", 429, { "retry-after": "5" })]);

    await expect(client.json(url)).rejects.toThrow("状態コード 429");
    expect(sleeps(events)).toEqual([5000, 5000, 5000, 5000]);
  });

  it("待つのは同じホストの取得だけで、同時接続の枠も持たない", async () => {
    const events: string[] = [];
    const wakes: (() => void)[] = [];
    const client = createClient({
      fetch: async (input) => {
        events.push(String(input));
        return events.length === 1 ? low() : ok();
      },
      sleep: () => new Promise((resolve) => wakes.push(resolve)),
      now: () => 1_000_000,
      maxConnections: 1,
    });

    await client.json(url);
    const waiting = client.json(url);
    await client.json(otherHostUrl);

    expect(events).toEqual([url, otherHostUrl]);
    wakes.forEach((wake) => wake());
    await waiting;
    expect(events).toEqual([url, otherHostUrl, url]);
  });
});

// --------------------------------------------------
// 同時接続
// --------------------------------------------------

describe("同時接続", () => {
  it("本文を読み終えるまでを含めて、10を超えない", async () => {
    let active = 0;
    let max = 0;
    const client = createClient({
      fetch: async () => {
        max = Math.max(max, ++active);
        const response = new Response("{}");
        response.json = async () => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          active--;
          return {};
        };
        return response;
      },
    });

    await Promise.all(Array.from({ length: 30 }, () => client.json(url)));

    expect(max).toBe(10);
  });
});
