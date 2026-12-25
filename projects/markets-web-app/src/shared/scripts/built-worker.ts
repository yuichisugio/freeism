import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { ViteBuilder } from "vite-plus";

/** 静的ファイルの、出力先からの相対パスと内容。 */
export interface StaticFile {
  path: string;
  content: string;
}

/**
 * 画面とWorkerのビルドの後に、静的ファイルの出力先と、Workerの構成の変数を返す。
 * 構成は、Cloudflare Vite pluginが静的ファイルの出力先の隣へ書いた`worker.config.json`から読む。
 */
export async function readBuiltWorker({ config, environments }: ViteBuilder) {
  const directory = resolve(config.root, environments.client!.config.build.outDir);
  const { env } = JSON.parse(await readFile(join(directory, "../worker.config.json"), "utf8")) as {
    env: Record<"APP_ENV" | "APP_HOST", { value: string }>;
  };
  return { directory, appEnv: env.APP_ENV.value, appHost: env.APP_HOST.value };
}

/** 静的ファイルの出力先から、名前が`pattern`に合うファイルをパスの順に読む。 */
export async function readStaticFiles(directory: string, pattern: RegExp): Promise<StaticFile[]> {
  const paths = (await readdir(directory, { recursive: true })).filter((path) =>
    pattern.test(path),
  );
  return Promise.all(
    paths
      .sort()
      .map(async (path) => ({ path, content: await readFile(join(directory, path), "utf8") })),
  );
}
