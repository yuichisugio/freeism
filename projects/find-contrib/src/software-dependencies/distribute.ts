/**
 * ライブラリの点を、本体と依存先に分ける。
 * サイトも読み込むため、ファイルとデータベースを読まない。
 *
 * @see ../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./distribute.test.ts
 */
import type { Dependency } from "../infra/github-dependencies/source.ts";
import config from "./config.json" with { type: "json" };

export type Weights = {
  /** 本体に残す割合。0から1。 */
  own: number;
  /** 依存を読まないファイルの、パスの始まり。 */
  exclude: string[];
  /** 依存先の名前ごとの重み。 */
  weights: Record<string, number>;
};

export type Library = { name: string; points: number; repositories: string[] };

/** 本体か依存先の1行。本体のweightとmanifestsはnull。 */
export type Row = {
  rank: number;
  name: string;
  points: number;
  weight: number | null;
  manifests: number | null;
  url: string;
};

// --------------------------------------------------
// 重み
// --------------------------------------------------

/** 重みのファイルで省いた項目の値。 */
export const DEFAULT_WEIGHTS: Weights = { own: config.own, exclude: [], weights: {} };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * 重みのJSONを読み、省いた項目を既定の値にする。
 * 書き間違いがあれば、何が違うかを示すエラーを投げる。
 */
export function readWeights(written: unknown): Weights {
  if (!isObject(written)) throw new Error("重みは、JSONのオブジェクトで書いてください。");
  const unknown = Object.keys(written).filter((item) => !(item in DEFAULT_WEIGHTS));
  if (unknown.length > 0) {
    throw new Error(
      `知らない項目があります: ${unknown.join("、")}\n書ける項目: ${Object.keys(DEFAULT_WEIGHTS).join("、")}`,
    );
  }
  const {
    own = DEFAULT_WEIGHTS.own,
    exclude = DEFAULT_WEIGHTS.exclude,
    weights = DEFAULT_WEIGHTS.weights,
  } = written;
  if (typeof own !== "number" || !(own >= 0 && own <= 1)) {
    throw new Error(`ownは、0から1の数で書いてください: ${JSON.stringify(own)}`);
  }
  // 空の文字列は、すべてのパスの始まりになるため、受け付けない。
  if (!Array.isArray(exclude) || exclude.some((path) => typeof path !== "string" || path === "")) {
    throw new Error(`excludeは、パスの始まりの配列で書いてください: ${JSON.stringify(exclude)}`);
  }
  if (!isObject(weights)) {
    throw new Error(`weightsは、名前と重みの組で書いてください: ${JSON.stringify(weights)}`);
  }
  for (const [name, weight] of Object.entries(weights)) {
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
      throw new Error(`${name}の重みは、0以上の数で書いてください: ${JSON.stringify(weight)}`);
    }
  }
  return { own, exclude, weights: weights as Record<string, number> };
}

// --------------------------------------------------
// 分配
// --------------------------------------------------

/**
 * 依存を、リポジトリごとにまとめる。
 * リポジトリが分からないものは、パッケージごとに1つにする。
 * 対象のOSS自身と、excludeのパスのファイルは除く。
 */
function groupDependencies(
  dependencies: Dependency[],
  repositories: string[],
  exclude: string[],
): Map<string, { name: string; url: string; files: Set<string> }> {
  const own = new Set(repositories.map((name) => name.toLowerCase()));
  const targets = new Map<string, { name: string; url: string; files: Set<string> }>();
  for (const { source, path, manager, package: packageName, repository } of dependencies) {
    if (exclude.some((prefix) => path.startsWith(prefix))) continue;

    const name = repository ?? `${manager}:${packageName}`;
    const key = name.toLowerCase();
    if (own.has(key)) continue;

    const url = repository === null ? "" : `https://github.com/${repository}`;
    const target = targets.get(key) ?? { name, url, files: new Set<string>() };
    target.files.add(`${source} ${path}`);
    targets.set(key, target);
  }
  return targets;
}

/**
 * ライブラリの点を、本体と依存先に分け、点の高い順に返す。
 * unmatchedは、重みに書かれていて、依存先にない名前。
 */
export function distribute(
  { name, points, repositories }: Library,
  dependencies: Dependency[],
  { own, exclude, weights }: Weights,
): { rows: Row[]; unmatched: string[] } {
  const targets = groupDependencies(dependencies, repositories, exclude);
  const written = new Map(
    Object.entries(weights).map(([each, weight]) => [each.toLowerCase(), weight]),
  );
  const weighted = [...targets].map(([key, target]) => ({
    ...target,
    weight: written.get(key) ?? config.weight,
  }));
  const total = weighted.reduce((sum, { weight }) => sum + weight, 0);

  // 依存先の点をこの刻みの整数倍にすると、どの順に足しても誤差が出ず、合計が元の点と一致する。
  const step = 2 ** (Math.floor(Math.log2(points || 1)) - 40);
  const pool = Math.floor((points * (1 - own)) / step);
  const shares = weighted.map(({ name: targetName, url, files, weight }) => {
    const units = total === 0 ? 0 : Math.floor((pool * weight) / total);
    return {
      name: targetName,
      points: units * step,
      weight,
      manifests: files.size,
      url,
    };
  });
  const self = {
    name,
    points: points - shares.reduce((sum, share) => sum + share.points, 0),
    weight: null,
    manifests: null,
    url: repositories.length > 0 ? `https://github.com/${repositories[0]}` : "",
  };

  // 同じ点は、本体、名前の順に並べる。
  const sorted = [self, ...shares.toSorted((a, b) => a.name.localeCompare(b.name))].toSorted(
    (a, b) => b.points - a.points,
  );
  let rank = 0;
  const rows = sorted.map((row, index) => {
    if (row.points !== sorted[index - 1]?.points) rank = index + 1;
    return { rank, ...row };
  });
  const unmatched = Object.keys(weights).filter((each) => !targets.has(each.toLowerCase()));
  return { rows, unmatched };
}
