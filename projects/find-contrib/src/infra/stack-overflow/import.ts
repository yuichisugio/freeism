/**
 * Stack Overflowの公式のデータダンプを取り込むコマンド。
 * node src/infra/stack-overflow/import.ts --archive stackoverflow.com.7z --fetched-at 2026-10-06
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import.test.ts
 */
import { spawn } from "node:child_process";
import { once } from "node:events";

import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseImportArguments } from "../common/import.ts";
import { importDump, splitLines } from "./import-dump.ts";

/**
 * 書庫の中の1つのファイルを、ディスクに展開せずに、1行ずつ返す。
 * 展開すると、100 GBを超えるため。
 */
async function* readArchive(archive: string, name: string): AsyncGenerator<string> {
  const child = spawn("bsdtar", ["-xOf", archive, name], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(child, "close").catch((error: NodeJS.ErrnoException) => {
    throw new CommandError(
      `bsdtarを動かせません。macOSには入っています。Linuxではlibarchive-toolsを入れてください: ${error.message}`,
    );
  });
  yield* splitLines(child.stdout.setEncoding("utf8"));
  const [code] = (await closed) as [number | null];
  if (code !== 0) throw new CommandError(`書庫の${name}を読めません: ${archive}`);
}

await runCommand(async () => {
  const { archive, fetchedAt } = parseImportArguments(["archive"]);
  await importDump({
    db: openDatabase(databasePath("stack-overflow"), new URL("./schema.sql", import.meta.url)),
    readLines: (name) => readArchive(archive, name),
    fetchedAt,
  });
});
