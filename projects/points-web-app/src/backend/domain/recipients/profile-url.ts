/**
 * 正規化したURLの長さの上限（bytes）。
 * 正規化したURLはASCIIだけで表されるため、文字数とbytes数が一致する。
 */
const MAX_NORMALIZED_URL_BYTES = 2_048;

/**
 * 公開Internet上の宛先として扱わない特殊用途のTLD・名前。
 */
const NON_PUBLIC_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "localdomain",
  "arpa",
  "test",
  "example",
  "invalid",
  "onion",
];

/**
 * 宛先のURL候補を、Accountsと同じ規則で比較用の文字列へ正規化する。
 * host小文字化・IDNのPunycode化・既定port除去・空path→`/`・dot segment解決はWHATWG URLのparserが行う。
 * この関数はfragmentの除去、percent-encodingの統一、受付制約の検査を加える。
 * @returns Accountsが受け付けないURLは`null`
 * @see ../../../../../accounts-web-app/src/backend/domain/verification/normalize-url.ts
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/verify-url.ja.md#url正規化
 * @see ./profile-url.test.ts
 */
export function normalizeProfileUrl(input: string): string | null {
  const parsed = URL.parse(input);
  if (parsed === null || !isAcceptableUrl(parsed)) return null;
  parsed.hash = "";
  // userinfoとfragmentを持たないため、`href`はoriginの後にpathとqueryだけが続く。
  const url = parsed.origin + unifyPercentEncoding(parsed.href.slice(parsed.origin.length));
  return url.length <= MAX_NORMALIZED_URL_BYTES ? url : null;
}

// --------------------------------------------------

/**
 * scheme・host・port・userinfoの受付制約を満たすかを判定する。
 */
function isAcceptableUrl(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    !url.hostname.endsWith(".") &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    isPublicHostname(url.hostname)
  );
}

/**
 * hostが公開Internet上の名前として受け付けられるかを判定する。
 * IP literalはすべて拒否する。
 * WHATWG URLは末尾ラベルが数値のhostをIPv4として解析するため、末尾ラベルが数字だけならIPv4 literalである。
 */
function isPublicHostname(hostname: string): boolean {
  if (hostname.startsWith("[")) return false;
  const labels = hostname.split(".");
  const topLevelLabel = labels.at(-1) ?? "";
  if (labels.length < 2 || /^\d+$/.test(topLevelLabel)) return false;
  return !NON_PUBLIC_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}

/**
 * percent-encodingの表記を統一する。
 * 非予約文字（`A-Z a-z 0-9 - . _ ~`）を表す`%XX`は復号し、残る`%xx`の16進は大文字にする（RFC 3986 §6.2.2.1–2）。
 */
function unifyPercentEncoding(value: string): string {
  return value.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => {
    const character = String.fromCharCode(Number.parseInt(hex, 16));
    return /^[A-Za-z0-9\-._~]$/.test(character) ? character : `%${hex.toUpperCase()}`;
  });
}
