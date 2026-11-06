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

// --------------------------------------------------

/**
 * クエリの値を、文字列の一覧にする。
 * Routerの読み方では、同じ名前の値は配列に、書き戻して同じ文字列になる数値と真偽値はその型になる。
 * 1件だけの値は配列にならないため、配列と1件の値のどちらも一覧にする。
 * 数値・真偽値として読んだ値は、元の文字列へ戻す。
 */
function searchStringsOf(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).flatMap((item) =>
    typeof item === "string" || typeof item === "number" || typeof item === "boolean"
      ? [String(item)]
      : [],
  );
}

/**
 * クエリの値を、1つの文字列として読む。
 * 同じ名前の値が複数あれば最初の値とし、値がなければ`undefined`とする。
 * 検索語の`123`や`true`のように、数値・真偽値として読んだ値も文字列に戻す。
 * @see ./search-params.test.ts
 */
export function searchTextOf(value: unknown): string | undefined {
  return searchStringsOf(value)[0];
}

/**
 * クエリの値を、2以上のページ番号として読む。
 * 1ページ目と、正しくない値は`undefined`とし、URLにページを書かない。
 * @see ./search-params.test.ts
 */
export function searchPageOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 2 ? value : undefined;
}

/**
 * クエリの値を、決まった選択肢の1つとして読む。
 * 選択肢にない値は`undefined`とする。
 * @see ./search-params.test.ts
 */
export function searchChoiceOf<const TChoice extends string>(
  value: unknown,
  choices: readonly TChoice[],
): TChoice | undefined {
  const text = searchTextOf(value);
  return choices.find((choice) => choice === text);
}

/**
 * クエリの値を、決まった選択肢の重複のない一覧として読む。
 * 選択肢にない値は除き、選択肢の順に並べる。
 * 1件もなければ`undefined`とする。
 * @see ./search-params.test.ts
 */
export function searchChoicesOf<const TChoice extends string>(
  value: unknown,
  choices: readonly TChoice[],
): TChoice[] | undefined {
  const texts = new Set(searchStringsOf(value));
  const selected = choices.filter((choice) => texts.has(choice));
  return selected.length === 0 ? undefined : selected;
}
