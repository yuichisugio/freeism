/** @see ./client.ts */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { BlockedError, createClient, FetchError, TooHeavyError } from "./client.ts";
import { CommandError } from "./command.ts";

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
function setup(
  responses: (() => Response)[],
  {
    requestsPerSecond = 10,
    ...options
  }: Partial<
    Pick<
      Parameters<typeof createClient>[0],
      "requestsPerSecond" | "headers" | "resumeAt" | "stopReason"
    >
  > = {},
) {
  const clock = createClock();
  const sent: number[] = [];
  const inits: RequestInit[] = [];
  const client = createClient({
    ...clock,
    ...options,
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
// GraphQLと、サービスごとの指示
// --------------------------------------------------

describe("graphql", () => {
  it("問い合わせと変数をPOSTで送り、dataを返す", async () => {
    const { client, inits } = setup([reply('{"data":{"count":2}}')]);
    expect(await client.graphql(url, "query { count }", { month: "2026-11" })).toEqual({
      count: 2,
    });
    expect(inits[0]!.method).toBe("POST");
    expect(new Headers(inits[0]!.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(inits[0]!.body as string)).toEqual({
      query: "query { count }",
      variables: { month: "2026-11" },
    });
  });

  it("errorsが返ったら取り直し、5回続いたら理由を書いたFetchErrorを投げる", async () => {
    const failed = reply('{"data":null,"errors":[{"message":"時間切れ"}]}');
    const { client, sent } = setup([failed, reply('{"data":{"count":2}}')]);
    expect(await client.graphql(url, "", {})).toEqual({ count: 2 });
    expect(sent).toEqual([0, 1000]);

    const reading = setup([failed]).client.graphql(url, "", {});
    await expect(reading).rejects.toThrow(FetchError);
    await expect(reading).rejects.toThrow("時間切れ");
  });

  const errors = (...types: string[]) =>
    reply(
      JSON.stringify({
        data: { node: null },
        errors: types.map((type) => ({ type, message: `${type}の説明` })),
      }),
    );

  it("ignoreの種類のerrorsだけなら、読めた分のdataを返す", async () => {
    const ignore = ["NOT_FOUND", "FORBIDDEN"];
    const { client, sent } = setup([errors("NOT_FOUND", "FORBIDDEN")]);
    expect(await client.graphql(url, "", {}, { ignore })).toEqual({ node: null });
    expect(sent).toHaveLength(1);

    const mixed = setup([errors("NOT_FOUND", "INTERNAL"), reply('{"data":{"node":1}}')]);
    expect(await mixed.client.graphql(url, "", {}, { ignore })).toEqual({ node: 1 });
    expect(mixed.sent).toHaveLength(2);
  });

  it.each([
    ["種類", { type: "RATE_LIMITED", message: "使い切りました" }],
    ["文", { message: "You have exceeded a secondary rate limit." }],
  ])("状態コードが200でも、制限と分かる%sなら、403と同じに待つ", async (_case, error) => {
    const limited = reply(JSON.stringify({ errors: [error] }));
    const { client, sent } = setup([limited, limited, reply('{"data":{"count":2}}')]);
    expect(await client.graphql(url, "", {})).toEqual({ count: 2 });
    expect(sent).toEqual([0, 60_000, 180_000]);

    const reading = setup([limited]).client.graphql(url, "", {});
    await expect(reading).rejects.toThrow(BlockedError);
  });

  it.each([
    ["502", reply("<html>", 502)],
    ["504", reply("<html>", 504)],
    ["リソースの上限", errors("RESOURCE_LIMITS_EXCEEDED")],
    [
      "種類のない時間切れ",
      reply(
        '{"data":null,"errors":[{"message":"Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug."}]}',
      ),
    ],
  ])("分けられる問い合わせは、%sなら取り直さずにTooHeavyErrorを投げる", async (_case, heavy) => {
    const { client, sent } = setup([heavy, reply('{"data":{"count":2}}')]);
    const reading = client.graphql(url, "", {}, { splittable: true });
    await expect(reading).rejects.toThrow(TooHeavyError);
    expect(sent).toHaveLength(1);

    const whole = setup([heavy, reply('{"data":{"count":2}}')]);
    expect(await whole.client.graphql(url, "", {})).toEqual({ count: 2 });
  });
});

describe("サービスごとの指示", () => {
  it("pauseのあとは、指定した時間だけ次を送らない", async () => {
    const { client, sent } = setup([ok]);
    await client.json(url);
    client.pause(10_000);
    await client.json(url);
    expect(sent).toEqual([0, 10_000]);
  });

  it("stopReasonが理由を返したら、取り直さずに、その文で止まる", async () => {
    const { client, sent } = setup([reply('{"reason":"使い切りました"}', 400)], {
      stopReason: async (response) => ((await response.json()) as { reason: string }).reason,
    });
    const reading = client.json(url);
    await expect(reading).rejects.toThrow(CommandError);
    await expect(reading).rejects.toThrow("使い切りました");
    expect(sent).toHaveLength(1);
  });

  it("stopReasonが本文を読んでも、理由を返さなければ取り直す", async () => {
    const { client, sent } = setup([reply("{}", 400), ok], {
      stopReason: async (response) => void (await response.json()),
    });
    expect(await client.json(url)).toEqual({ a: 1 });
    expect(sent).toHaveLength(2);
  });
});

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

  it("本文の一部だけを、位置を指定して読む", async () => {
    const { client, inits } = setup([reply("bcd", 206)]);
    expect(Buffer.from(await client.range(url, 1, 4)).toString()).toBe("bcd");
    expect(inits[0]!.headers).toMatchObject({ Range: "bytes=1-3" });
    await expect(setup([reply("bc", 206)]).client.range(url, 1, 4)).rejects.toThrow(FetchError);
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

  it("URLごとに決めたヘッダーを、User-Agentと一緒に送る", async () => {
    const { client, inits } = setup([ok], { headers: (target) => ({ "X-Url": target }) });
    await client.json(url);
    const headers = new Headers(inits[0]!.headers);
    expect(headers.get("x-url")).toBe(url);
    expect(headers.get("user-agent")).toBe("find-contrib/0.3");
  });

  it("pageは、本文とヘッダーを返す", async () => {
    const { client } = setup([reply('[{"a":1}]', 200, { "total-count": "457" })]);
    const { body, headers } = await client.page<{ a: number }[]>(url);
    expect(body).toEqual([{ a: 1 }]);
    expect(headers.get("total-count")).toBe("457");
  });

  it("401は、やり直さずに止め、トークンを表示しない", async () => {
    const { client, sent } = setup([reply("", 401)], {
      headers: () => ({ Authorization: "secret" }),
    });
    const error = await client.json(url).catch((reason: Error) => reason);
    expect(error).toBeInstanceOf(CommandError);
    expect((error as Error).message).toContain("トークン");
    expect((error as Error).message).not.toContain("secret");
    expect(sent).toHaveLength(1);
  });
});

// --------------------------------------------------
// 残りの回数
// --------------------------------------------------

describe("残りの回数", () => {
  const resumeAt = (headers: Headers) => Number(headers.get("reset")) || undefined;
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("使い切ったら、回数が戻る時刻まで次を送らず、待つことを表示する", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const used = reply('{"a":1}', 200, { reset: "3600000" });
    const { client, sent } = setup([used, ok, ok], { resumeAt });
    for (let count = 0; count < 3; count++) await client.json(url);
    expect(sent).toEqual([0, 3_600_000, 3_600_100]);
    expect(log).toHaveBeenCalledOnce();
  });

  it("制限の応答が回数の戻る時刻を示したら、1分ではなくその時刻まで待つ", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { client, sent } = setup([reply("", 403, { reset: "3600000" }), ok], { resumeAt });
    await client.json(url);
    expect(sent).toEqual([0, 3_600_000]);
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
