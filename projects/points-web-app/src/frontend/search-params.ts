/**
 * 名前ごとの値を、経路のクエリの文字列にする。
 * 配列は同じ名前で並べ、`undefined`の値は書かない。
 * 標準の`parseSearchWith((value) => value)`の読み方と組にし、OAuth Providerの署名付きのクエリを、Routerの`searchStr`・`href`でも元と同じ文字列に戻して署名を保つ。
 * TanStack Routerの既定の書き方は、同じ名前の値を1つのJSONの配列にして書く。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see https://tanstack.com/router/latest/docs/framework/react/guide/custom-search-param-serialization
 * @see ./search-params.test.ts
 */
export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
  }
  const searchStr = params.toString();
  return searchStr === "" ? "" : `?${searchStr}`;
}
