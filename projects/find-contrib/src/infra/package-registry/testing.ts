/**
 * テスト用の偽のパッケージの管理ツール。
 * URLごとに決めた応答を返し、決めていないURLには404を返す。
 *
 * @see ./crawl.test.ts
 */
import { createClient } from "../common/client.ts";

/** 偽の応答を返すクライアントを作る関数と、受けたURLの記録を返す。 */
export function fakeRegistries(answers: Record<string, unknown>) {
  const requests: string[] = [];
  const send = async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    return url in answers
      ? Response.json(answers[url])
      : new Response("Not Found", { status: 404 });
  };
  // 通信の間隔は、待たずに時計を進める。
  let time = 0;
  const client = () =>
    createClient({
      requestsPerSecond: 1,
      fetch: send as typeof fetch,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    });
  return { client, requests };
}
