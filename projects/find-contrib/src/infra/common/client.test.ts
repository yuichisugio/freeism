/** @see ./client.ts */
import { describe, expect, it } from "vite-plus/test";

import { BlockedError, createClient, FetchError } from "./client.ts";

const url = "https://zenn.dev/api/articles";

/** 応答を1回分作る。 */
function reply(body: string, status = 200, headers: Record<string, string> = {}) {
  return () => new Response(body, { status, headers });
}

const ok = reply('{"a":1}');

/**
 * sleepで待った分だけ進む時計を作る。
 * 並行して待っても、二重には進まない。
 */
function createClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms: number) => {
      const until = time + ms;
      await Promise.resolve();
      time = Math.max(time, until);
    },
  };
}

/**
 * responsesを呼び出し順に返すクライアントを作る。
 * 足りない分は最後の要素を使う。
 * sentには送った時刻を記録する。
 */
function setup(responses: (() => Response)[], { requestsPerSecond = 10 } = {}) {
  const clock = createClock();
  const sent: number[] = [];
  const inits: RequestInit[] = [];
  const client = createClient({
    ...clock,
    requestsPerSecond,
    fetch: async (_input, init) => {
      sent.push(clock.now());
      inits.push(init!);
      return responses[Math.min(sent.length, responses.length) - 1]!();
    },
  });
  return { client, sent, inits };
}

/** 最初のhold件の応答を、hold件とも送り終えるまで返さないクライアントを作る。 */
function setupHeld({
  hold,
  first,
  rest,
}: {
  hold: number;
  first: () => Response;
  rest: () => Response;
}) {
  const clock = createClock();
  const sent: number[] = [];
  const held = Promise.withResolvers<void>();
  const client = createClient({
    ...clock,
    requestsPerSecond: 6,
    fetch: async () => {
      sent.push(clock.now());
      if (sent.length > hold) return rest();
      if (sent.length === hold) held.resolve();
      await held.promise;
      return first();
    },
  });
  return { client, sent };
}

/** 1つのURLを読み、送った時刻を返す。 */
async function run(responses: (() => Response)[]) {
  const { client, sent } = setup(responses);
  await client.json(url);
  return { sent };
}

// --------------------------------------------------
// 間隔と応答の扱い
// --------------------------------------------------

describe("間隔と応答の扱い", () => {
  it("1秒に送る回数を守る", async () => {
    const { client, sent } = setup([ok], { requestsPerSecond: 2 });
    await Promise.all([client.json(url), client.json(url), client.json(url)]);
    expect(sent).toEqual([0, 500, 1000]);
  });

  it("本文をそのまま返す", async () => {
    const body = await setup([reply("abc")]).client.bytes(url);
    expect(body?.toString()).toBe("abc");
  });

  it("goneに含めた状態コードは、再試行せずundefinedを返す", async () => {
    expect(await setup([reply("", 404)]).client.json(url)).toBeUndefined();
    expect(await setup([reply("", 403)]).client.json(url, [403, 404])).toBeUndefined();
    expect(await setup([reply("", 404)]).client.bytes(url)).toBeUndefined();
  });

  it("500と壊れたJSONは、間隔を延ばして取り直す", async () => {
    const { client, sent } = setup([reply("", 500), reply("{"), ok]);
    expect(await client.json(url)).toEqual({ a: 1 });
    expect(sent).toEqual([0, 1000, 3000]);
  });

  it("通信の失敗は取り直す", async () => {
    const failed = () => {
      throw new TypeError("fetch failed");
    };
    expect((await run([failed, ok])).sent).toEqual([0, 1000]);
  });

  it("5回とも読めなければFetchErrorを投げる", async () => {
    const { client, sent } = setup([reply("", 500)]);
    await expect(client.json(url)).rejects.toThrow(FetchError);
    expect(sent).toHaveLength(5);
  });

  it("User-Agentに名前と版だけを入れる", async () => {
    const { client, inits } = setup([ok]);
    await client.json(url);
    expect(new Headers(inits[0]!.headers).get("user-agent")).toBe("find-contrib/0.3");
  });
});

// --------------------------------------------------
// 制限への対応
// --------------------------------------------------

describe("制限への対応", () => {
  it("制限が返ったら、応答の指示か1分から始めて延ばしながら待つ", async () => {
    expect((await run([reply("", 429, { "retry-after": "120" }), ok])).sent).toEqual([0, 120_000]);
    expect((await run([reply("", 503), reply("", 403), ok])).sent).toEqual([0, 60_000, 180_000]);
  });

  it("応答の指示が同じでも、続いた制限は待ちを延ばす", async () => {
    const limited = reply("", 429, { "retry-after": "120" });
    expect((await run([limited, limited, ok])).sent).toEqual([0, 120_000, 360_000]);
  });

  it("延ばす前に送った通信の成功が遅れて届いても、制限を数え直さない", async () => {
    const clock = createClock();
    const sent: number[] = [];
    const held = Promise.withResolvers<void>();
    let early: Promise<unknown>;
    const client = createClient({
      ...clock,
      requestsPerSecond: 10,
      fetch: async () => {
        sent.push(clock.now());
        if (sent.length === 1) {
          await held.promise;
          return ok();
        }
        if (sent.length === 2) return reply("", 429)();
        if (sent.length === 3) {
          // 先に送った1件目の200を届けてから、2回目の制限を返す。
          held.resolve();
          await early;
          return reply("", 429)();
        }
        return ok();
      },
    });
    early = client.json(url);
    await Promise.all([early, client.json(url)]);
    expect(sent[3]! - sent[2]!).toBe(120_000);
  });

  it("制限が5回続いたらBlockedErrorを投げる", async () => {
    await expect(setup([reply("", 429)]).client.json(url)).rejects.toThrow(BlockedError);
  });

  it("並行した取得もBlockedErrorで終わり、そのあとは送らない", async () => {
    const { client, sent } = setup([reply("", 429)]);
    const results = await Promise.allSettled([client.json(url), client.json(url)]);
    expect(results.map((result) => result.status === "rejected" && result.reason)).toEqual([
      expect.any(BlockedError),
      expect.any(BlockedError),
    ]);
    const count = sent.length;
    await expect(client.json(url)).rejects.toThrow(BlockedError);
    expect(sent).toHaveLength(count);
  });

  it("読めた応答があれば、制限を数え直す", async () => {
    const limited = reply("", 429);
    const fourTimes = [limited, limited, limited, limited];
    const { client } = setup([...fourTimes, ok, ...fourTimes, ok]);
    expect(await client.json(url)).toEqual({ a: 1 });
    expect(await client.json(url)).toEqual({ a: 1 });
  });

  it("1つのURLを試すのは、制限のときも合わせて5回まで", async () => {
    const forbidden = reply("", 403);
    const failed = reply("", 500);
    const { client, sent } = setup([forbidden, forbidden, failed]);
    await expect(client.json(url)).rejects.toThrow(FetchError);
    expect(sent).toHaveLength(5);
  });

  it("同時に送った6つがまとめて429になっても、1回の制限として数える", async () => {
    const { client, sent } = setupHeld({ hold: 6, first: reply("", 429), rest: ok });
    await expect(
      Promise.all(Array.from({ length: 6 }, () => client.json(url))),
    ).resolves.toHaveLength(6);
    expect(sent).toHaveLength(12);
    expect(sent.slice(6).every((time) => time >= 60_000 && time < 120_000)).toBe(true);
  });
});
