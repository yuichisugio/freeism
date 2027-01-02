/**
 * OpenAlexの公開スナップショットから、文献と引用を取得するコマンド。
 * node src/infra/openalex/fetch.ts --all
 * node src/infra/openalex/fetch.ts --files 20
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath } from "../common/database.ts";
import { crawlWorks } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { all: { type: "boolean" }, files: { type: "string" } },
  });
  const count = Number(values.files);
  if (Boolean(values.all) === (values.files !== undefined)) {
    throw new CommandError("--allと--filesの、どちらか1つを指定してください。");
  }
  if (!values.all && !(Number.isInteger(count) && count > 0)) {
    throw new CommandError("--filesには、1以上の整数を指定してください。");
  }

  await crawlWorks({
    database: databasePath("openalex"),
    // 公開のS3なので、回数の決まりはない。1つのファイルを、数十回に分けて読む。
    client: createClient({ requestsPerSecond: 200 }),
    count: values.all ? undefined : count,
  });
});
