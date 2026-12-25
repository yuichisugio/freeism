/**
 * ローカルで受け付けるloopbackのhost。
 */
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * 接続先Accountsのoriginの入力を検査し、URL Standardで直列化したoriginを返す。
 * HTTPSでpath・query・fragment・userinfoを含まない値を受け付け、`allowLoopbackHttp`のときだけloopbackのHTTPも受け付ける。
 * 直列化したoriginは小文字のhostで既定のportを除くため、保存と比較にこの値を使う。
 * @returns 受け付けない値は`null`
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./accounts-origin.test.ts
 */
export function parseAccountsOrigin(
  input: string,
  { allowLoopbackHttp }: { allowLoopbackHttp: boolean },
): string | null {
  const url = URL.parse(input);
  if (url === null) return null;
  const isAllowedScheme =
    url.protocol === "https:" ||
    (allowLoopbackHttp && url.protocol === "http:" && LOOPBACK_HOSTNAMES.has(url.hostname));
  // path・query・fragment・userinfoを含まなければ、`href`はoriginに`/`を付けた値だけになる。
  const hasOnlyOrigin = url.href === `${url.origin}/`;
  return isAllowedScheme && hasOnlyOrigin ? url.origin : null;
}

/**
 * 検査済みのoriginを、URL Standardで直列化する。
 */
export function serializeOrigin(origin: string): string {
  return new URL(origin).origin;
}
