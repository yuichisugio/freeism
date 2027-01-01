/**
 * ダウンロード数を、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ダウンロード数」
 */
import { CommandError } from "../common/command.ts";
import { readDatabase } from "../common/database.ts";
import type { Downloads } from "./api.ts";

/**
 * packagesのmonthのダウンロード数を、packagesの順に返す。
 * 取得していないものがあれば、取得のコマンドを示すエラーを投げる。
 */
export function readDownloads(
  database: string,
  packages: string[],
  month: string,
): ({ package: string } & Downloads)[] {
  const command = `node src/infra/package-registry/fetch.ts --month ${month} --target {対象のファイル}`;
  const db = readDatabase(database, command);
  try {
    const select = db.prepare(
      "SELECT package, downloads, basis FROM downloads WHERE package = ? AND month = ?",
    );
    return packages.map((name) => {
      const row = select.get(name, month);
      if (!row) {
        throw new CommandError(
          `${month}のダウンロード数がありません: ${name}\n先に取得してください: ${command}`,
        );
      }
      return { ...row } as { package: string } & Downloads;
    });
  } finally {
    db.close();
  }
}
