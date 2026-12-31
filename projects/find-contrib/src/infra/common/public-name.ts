/**
 * 公開の表示名から、連絡先になるものを除く。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「個人情報と規約」
 * @see ./public-name.test.ts
 */

/** メールアドレスの形。 */
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/** メールアドレスの入った表示名を、空にする。 */
export const publicName = (name: string) => (EMAIL.test(name) ? "" : name);
