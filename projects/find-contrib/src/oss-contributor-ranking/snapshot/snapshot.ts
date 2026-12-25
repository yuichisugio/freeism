import { join } from "node:path";

import type { AccountVerdict, GoUsage, PackageRecord, RepositoryActivity } from "../core/types.ts";
import { readJson, readJsonLines, replaceDirectory, writeJson, writeJsonLines } from "./files.ts";

/**
 * 計算の入力。
 * 補正、除外、統合の前のデータを持つ。
 * activitiesのキーは、小文字の owner/repo。
 */
export type Snapshot = {
  manifest: {
    id: string;
    goSeed: number;
    goModules: { path: string; version: string }[];
    failures: { repository: string; reason: string }[];
    /**
     * 非表示にする人の一覧を適用したか。
     * 人数と名前は持たない。
     */
    hiddenListApplied: boolean;
  };
  packages: PackageRecord[];
  activities: Map<string, RepositoryActivity>;
  goUsage: GoUsage;
  accounts: AccountVerdict[];
};

type GoUsageRow = { module: string } & GoUsage[string];

/** スナップショットのフォルダの中のファイル名。 */
const files = {
  manifest: "manifest.json",
  packages: "packages.jsonl.gz",
  activities: "activities.jsonl.gz",
  goUsage: "go-usage.jsonl.gz",
  accounts: "accounts.jsonl.gz",
};

/**
 * スナップショットをフォルダへ書く。
 * 既存のフォルダは、全部書き終わってから置き換える。
 * @see ../../../docs/specification/v0.2/main.ja.md 公開するデータ
 * @see ./snapshot.test.ts
 */
export async function writeSnapshot(directory: string, snapshot: Snapshot): Promise<void> {
  const goUsage = Object.entries(snapshot.goUsage).map(([module, usage]) => ({ module, ...usage }));

  await replaceDirectory(directory, async (temporary) => {
    await writeJson(join(temporary, files.manifest), snapshot.manifest);
    await writeJsonLines(join(temporary, files.packages), snapshot.packages);
    await writeJsonLines(join(temporary, files.activities), snapshot.activities.values());
    await writeJsonLines(join(temporary, files.goUsage), goUsage);
    await writeJsonLines(join(temporary, files.accounts), snapshot.accounts);
  });
}

/** 1行1件のファイルを、配列にして読む。 */
async function readRows<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of readJsonLines<T>(path)) rows.push(row);
  return rows;
}

/**
 * writeSnapshotで書いたフォルダを読む。
 * @see ./snapshot.test.ts
 */
export async function readSnapshot(directory: string): Promise<Snapshot> {
  const activities = await readRows<RepositoryActivity>(join(directory, files.activities));
  const goUsage = await readRows<GoUsageRow>(join(directory, files.goUsage));

  return {
    manifest: await readJson(join(directory, files.manifest)),
    packages: await readRows(join(directory, files.packages)),
    activities: new Map(activities.map((activity) => [activity.repository, activity])),
    goUsage: Object.fromEntries(goUsage.map(({ module, ...usage }) => [module, usage])),
    accounts: await readRows(join(directory, files.accounts)),
  };
}
