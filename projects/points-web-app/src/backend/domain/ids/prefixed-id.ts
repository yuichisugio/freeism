/**
 * Points独自の内部IDに付ける、対象を示す接頭辞。
 * 評価軸・パッケージは接頭辞のない標準Nano ID、Better Authの標準モデルはライブラリの規則で発行する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#idと照合キー
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
type IdPrefix =
  | "req"
  | "idem"
  | "ledger"
  | "ecver"
  | "pkgver"
  | "pkgcmp"
  | "mesver"
  | "ctrg"
  | "adver"
  | "acon"
  | "ann"
  | "ntf";

/**
 * 作った順に並べるため、UUIDv7で発行する接頭辞。
 * ポイント増減履歴は同じ確定日時の元取引の順、月別設定のバージョンと訂正の契機は同じ基準時刻の中の順に使う。
 */
const ORDERED_ID_PREFIXES: ReadonlySet<IdPrefix> = new Set(["ledger", "mesver", "ctrg"]);

/**
 * UUIDv7の、同じミリ秒の中のカウンター（`rand_a`の12ビット）の上限。
 */
const MAX_UUID_V7_COUNTER = 0xfff;

/**
 * このWorkerで最後に作ったUUIDv7の時刻（Unixミリ秒）と、その時刻の中のカウンター。
 */
let lastUuidV7Ms = 0;
let uuidV7Counter = 0;

/**
 * 接頭辞とUUIDを組み合わせた内部IDを発行する。
 * 例えば`req`からは`req_550e8400-e29b-41d4-a716-446655440000`の形のIDを作る。
 * ポイント増減履歴（`ledger`）・月別設定のバージョン（`mesver`）・訂正の契機（`ctrg`）は、IDの昇順で作った順に並ぶよう、UUIDv7にする。
 * それ以外はUUIDv4にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 * @see ./prefixed-id.test.ts
 */
export function createPrefixedId(prefix: IdPrefix): string {
  return `${prefix}_${ORDERED_ID_PREFIXES.has(prefix) ? createMonotonicUuidV7() : crypto.randomUUID()}`;
}

// --------------------------------------------------

/**
 * 同じWorkerの中で作った順に辞書順で増えるUUIDv7を作る。
 * 先頭48ビットをUnixミリ秒、`rand_a`の12ビットを同じミリ秒の中で増やすカウンター、残りを乱数とする（RFC 9562の6.2節の方法1）。
 * カウンターが上限を超えたら、時刻を1ミリ秒進めて0から数え直す。
 */
function createMonotonicUuidV7(): string {
  const now = Date.now();
  if (now > lastUuidV7Ms) {
    lastUuidV7Ms = now;
    uuidV7Counter = 0;
  } else if (uuidV7Counter < MAX_UUID_V7_COUNTER) {
    uuidV7Counter += 1;
  } else {
    lastUuidV7Ms += 1;
    uuidV7Counter = 0;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // 48ビットの時刻はビット演算の32ビットを超えるため、下位のバイトから割り算で書く。
  for (let index = 5, ms = lastUuidV7Ms; index >= 0; index -= 1, ms = Math.floor(ms / 256)) {
    bytes[index] = ms % 256;
  }
  bytes[6] = 0x70 | (uuidV7Counter >> 8);
  bytes[7] = uuidV7Counter & 0xff;
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
