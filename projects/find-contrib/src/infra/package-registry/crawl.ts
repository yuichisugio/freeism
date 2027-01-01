/**
 * 対象のパッケージの、1か月のダウンロード数を集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ダウンロード数」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { upsert } from "../common/database.ts";
import { checkFailures, runUnits, unreadNamed } from "../common/units.ts";
import { type Downloads, REGISTRIES, requireWholeMonth } from "./api.ts";

/**
 * {管理ツール}:{名前}を分ける。
 * 知らない管理ツールか、名前がなければ、エラーを投げる。
 */
function parsePackage(text: string) {
  const [, registry = "", name] = /^([^:]*):(.+)$/.exec(text) ?? [];
  if (!Object.hasOwn(REGISTRIES, registry) || !name) {
    throw new CommandError(
      `packagesは、{管理ツール}:{名前}の形で書いてください: ${text}\n` +
        `使える管理ツール: ${Object.keys(REGISTRIES).join("、")}`,
    );
  }
  return { registry, name };
}

/**
 * パッケージごとに、monthのダウンロード数を読んで保存する。
 * 見つからないパッケージがあれば、名前を書いたエラーを投げる。
 */
export async function crawlDownloads({
  db,
  createClient,
  month,
  packages,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  /** 管理ツールごとに、通信の間隔を分けて持つクライアントを作る。 */
  createClient: () => Client;
  month: string;
  packages: string[];
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  // 途中まで読まないように、書き方は先にすべて確かめる。
  const parsed = new Map(packages.map((text) => [text, parsePackage(text)]));
  const clients = new Map<string, Client>();
  const clientOf = (registry: string) => {
    const client = clients.get(registry) ?? createClient();
    clients.set(registry, client);
    return client;
  };

  const failed = await runUnits<Downloads>(db, {
    label: "ダウンロード数",
    unread: unreadNamed(db, month, [...parsed.keys()], { startedAt: refreshBefore }),
    concurrency: 1,
    now,
    fetch: async (unit) => {
      const { registry, name } = parsed.get(unit.name)!;
      requireWholeMonth({ registry, label: unit.name }, month, now());
      const found = await REGISTRIES[registry]!({
        client: clientOf(registry),
        name,
        month,
        now: now(),
      });
      if (!found) throw new CommandError(`見つからないパッケージがあります: ${unit.name}`);
      return found;
    },
    save: (unit, { downloads, basis }, fetchedAt) => {
      upsert(db, "downloads", {
        package: unit.name,
        month,
        downloads,
        basis,
        fetched_at: fetchedAt,
      });
      return "done";
    },
  });
  checkFailures(failed);
}
