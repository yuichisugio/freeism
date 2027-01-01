/**
 * 対象のリポジトリの、スター数と直接の依存を集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「スター数と依存」
 * @see ./crawl.test.ts
 */
import { posix } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { transaction } from "../common/database.ts";
import { monthRound } from "../common/units.ts";
import { readManifestDependencies, readRepository } from "./api.ts";
import config from "./config.json" with { type: "json" };
import { saveRepository } from "./store.ts";

/** 依存の一覧で使う管理ツールの名前のうち、ダウンロード数と違う書き方のもの。 */
const MANAGERS: Record<string, string> = { pip: "pypi", rust: "crates", composer: "packagist" };

const LOCKFILES = new Set(config.lockfiles);

/**
 * リポジトリを1つずつ読んで保存する。
 * 今の月に読んだものと、refreshBeforeより後に読んだものは、読み直さない。
 * 見つからないリポジトリがあれば、ほかを読んでから、名前を示すエラーを投げる。
 */
export async function crawlGithubDependencies({
  db,
  client,
  repositories,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  /** 対象のファイルに書かれた{owner}/{repo}。 */
  repositories: string[];
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const findFetchedAt = db.prepare(
    `SELECT fetched_at FROM repository_names
     JOIN repositories ON id = repository_id WHERE repository_names.name = ?`,
  );
  const { startedAt } = monthRound(now(), refreshBefore);
  const missing: string[] = [];

  for (const writtenName of repositories) {
    const fetchedAt = findFetchedAt.get(writtenName.toLowerCase())?.fetched_at as
      | string
      | undefined;
    if (fetchedAt !== undefined && fetchedAt >= startedAt) continue;

    const repository = await readRepository(client, writtenName);
    if (!repository) {
      missing.push(writtenName);
      continue;
    }
    const manifests = repository.manifests.filter(
      ({ filename }) => !LOCKFILES.has(posix.basename(filename)),
    );
    const dependencies = (await readManifestDependencies(client, manifests))
      .filter(({ relationship }) => relationship !== "transitive")
      .map(({ path, packageManager, packageName, repository: found }) => {
        const manager = packageManager.toLowerCase();
        return {
          path,
          manager: MANAGERS[manager] ?? manager,
          package: packageName,
          repository: found?.nameWithOwner ?? null,
        };
      });
    transaction(db, () =>
      saveRepository(db, writtenName, repository, dependencies, now().toISOString()),
    );
    console.log(`${repository.name}: ファイル${manifests.length}件、依存${dependencies.length}件`);
  }

  if (missing.length > 0) {
    throw new CommandError(
      `見つからないか、このトークンで見られないリポジトリがあります: ${missing.join("、")}`,
    );
  }
}
