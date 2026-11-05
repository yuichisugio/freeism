import { recipientKeyOf } from "./recipient-key";

/**
 * 帰属を判定する対象の初回行の列。
 * `userId`は今の増減対象の本人、`recipientKey`は保存した受取先キー、`receivedAt`は受領日時（未受領なら`null`）とする。
 */
export interface AttributedTarget {
  userId: string | null;
  recipientKey: string;
  receivedAt: number | null;
}

/**
 * 時刻`contextAt`の文脈での対象の帰属を、受取先キーで返す。
 * 文脈の時刻以前に受領した対象は受領した本人、それ以外は保存した受取先キー（最初から本人の対象は本人のキー）とする。
 * 文脈の時刻は、初回の分配では元取引の位置、訂正では契機の位置の時刻とする。
 * 受領の時刻は、ほかの元取引・契機の時刻と重ならないため、時刻だけで位置と比べられる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 * @see ./attribution.test.ts
 */
export function identityAt(
  { userId, recipientKey, receivedAt }: AttributedTarget,
  contextAt: number,
): string {
  return userId !== null && receivedAt !== null && receivedAt <= contextAt
    ? recipientKeyOf({ type: "USER", userId })
    : recipientKey;
}
