/**
 * Chromeウェブストアのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 */

/** 取得するコマンドを返す。 */
export const fetchCommand = (hasTarget: boolean) =>
  `node src/infra/chrome-web-store/fetch.ts --all${hasTarget ? " --target {対象のファイル}" : ""}`;
