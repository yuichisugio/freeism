/**
 * package-registry.dbを読んで、対象のライブラリに点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./evaluate.test.ts
 */
import type { Target } from "../../infra/common/target.ts";
import type { Downloads } from "../../infra/package-registry/api.ts";
import { readDownloads } from "../../infra/package-registry/source.ts";
import config from "./config.json" with { type: "json" };
import { libraryScore } from "./score.ts";

/** result.jsonの内容。 */
export type LibraryResult = {
  name: string;
  month: string;
  repositories: string[];
  points: number;
  usage: number;
  stars: number;
  packages: ({ package: string; baseline: number } & Downloads)[];
};

/** パッケージの管理ツールの基準値を返す。 */
function baselineOf(name: string): number {
  const baselines: Record<string, number> = config.downloads.baselines;
  return baselines[name.slice(0, name.indexOf(":"))]!;
}

/**
 * 対象のパッケージのダウンロード数と、リポジトリのスター数から、点を付ける。
 * スター数は、いちばん多いリポジトリのもの。
 * 取得していないパッケージがあれば、取得のコマンドを示すエラーを投げる。
 */
export function evaluateLibrary({
  database,
  month,
  target,
  repositories,
}: {
  /** package-registry.dbの場所。 */
  database: string;
  month: string;
  target: Target;
  repositories: { name: string; stars: number }[];
}): LibraryResult {
  const names = [...new Set(target.packages)];
  const downloads = names.length > 0 ? readDownloads(database, names, month) : [];
  const packages = downloads.map((one) => ({ ...one, baseline: baselineOf(one.package) }));
  const stars = Math.max(0, ...repositories.map((repository) => repository.stars));
  const { usage, points } = libraryScore({ packages, stars });
  return {
    name: target.name,
    month,
    repositories: repositories.map((repository) => repository.name),
    points,
    usage,
    stars,
    packages,
  };
}
