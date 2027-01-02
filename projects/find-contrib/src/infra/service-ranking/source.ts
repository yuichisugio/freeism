/**
 * ドメインの順位の区切りを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./import-files.test.ts
 */
import { CommandError } from "../common/command.ts";
import { readDatabase } from "../common/database.ts";

/**
 * ドメインが入っている、元データの区切り。
 * radarとcruxは「上位何位以内」の数で、元データになければnull。
 */
export type Domain = {
  domain: string;
  radar: number | null;
  crux: number | null;
  /** Radarが、ne.jpのようなサフィックスの全体をまとめた行か。 */
  isSuffix: boolean;
  /** 所有会社。 */
  owner: string | null;
};

/**
 * monthのドメインを、名前の順に返す。
 * 取り込んでいなければ、取り込みのコマンドを示すエラーを投げる。
 */
export function readDomains(database: string, month: string): Domain[] {
  const command = `node src/infra/service-ranking/import.ts --month ${month} --input {元データのフォルダ}`;
  const db = readDatabase(database, command);
  try {
    const rows = db
      .prepare(
        `SELECT domain, radar, crux, is_suffix AS isSuffix, owner
         FROM domains WHERE month = ? ORDER BY domain`,
      )
      .all(month) as (Omit<Domain, "isSuffix"> & { isSuffix: number })[];
    if (rows.length === 0) {
      throw new CommandError(`${month}の順位がありません。\n先に取り込んでください: ${command}`);
    }
    return rows.map((row) => ({ ...row, isSuffix: row.isSuffix === 1 }));
  } finally {
    db.close();
  }
}
