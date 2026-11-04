/**
 * 値を、オブジェクトのキーを並べ替えたJSONにしてSHA-256を求め、16進数64文字で返す。
 * キーの順だけが違う値は同じハッシュになり、配列は要素の順を保つ。
 * 冪等性の要求内容の照合と、確認項目の`validationHash`に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 * @see ./canonical-json-hash.test.ts
 */
export async function hashCanonicalJson(value: unknown): Promise<string> {
  const json = JSON.stringify(value, sortObjectKeys);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * `JSON.stringify()`の置換関数として、オブジェクトをキーの順に並べ替えた写しへ置き換える。
 */
function sortObjectKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
}
