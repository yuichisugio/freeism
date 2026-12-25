import { createClient, type Client } from "./client.ts";

/** GraphQLへ送られた本文。 */
export type GraphqlRequest = { query: string; variables: Record<string, string> };

/**
 * 通信をせず、respondの戻り値を応答にするクライアントを作る。
 * undefinedは404、文字列はそのままの本文、Responseはそのままの応答、ほかはJSONにする。
 * urlsには、通信したURLを順に記録する。
 */
export function fakeClient(respond: (url: URL, init: RequestInit) => unknown): {
  client: Client;
  urls: string[];
} {
  const urls: string[] = [];
  const client = createClient({
    fetch: async (input, init) => {
      const url = String(input);
      urls.push(url);
      const body = await respond(new URL(url), init!);
      if (body instanceof Response) return body;
      if (body === undefined) return new Response('{"error":"not found"}', { status: 404 });
      return new Response(typeof body === "string" ? body : JSON.stringify(body));
    },
    sleep: async () => {},
  });

  return { client, urls };
}

/** GraphQLの本文を読む。 */
export function graphqlRequest(init: RequestInit): GraphqlRequest {
  return JSON.parse(init.body as string) as GraphqlRequest;
}
