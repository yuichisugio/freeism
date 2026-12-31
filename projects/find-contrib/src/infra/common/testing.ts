/**
 * 取得と評価のテストで共通に使う、中断の再現と対象の見本。
 */
import type { Client } from "./client.ts";
import type { Target } from "./target.ts";

/** honoを対象にする指定を作り、changesの項目を置き換える。 */
export const target = (changes: Partial<Target> = {}): Target => ({
  name: "hono",
  repositories: [],
  keywords: [],
  zennTopics: [],
  qiitaTags: [],
  devToTags: [],
  stackOverflowTags: [],
  openCollective: [],
  chromeExtensions: [],
  translations: [],
  ...changes,
});

/**
 * limit回の通信のあとは、例外を投げる。
 * クライアントが再試行しないように、クライアントの外で投げる。
 */
export function stopAfter(client: Client, limit: number): Client {
  let count = 0;
  const guard = () => {
    if (++count > limit) throw new Error("中断");
  };
  return {
    bytes: async (url, gone) => {
      guard();
      return client.bytes(url, gone);
    },
    json: async <T>(url: string, gone?: readonly number[]) => {
      guard();
      return client.json<T>(url, gone);
    },
    page: async <T>(url: string) => {
      guard();
      return client.page<T>(url);
    },
    graphql: async <T>(url: string, query: string, variables: Record<string, unknown>) => {
      guard();
      return client.graphql<T>(url, query, variables);
    },
    pause: client.pause,
  };
}
