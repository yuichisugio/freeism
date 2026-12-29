import path from "node:path";

import type { ViteBuilder } from "vite";

/**
 * ビルドした静的ファイルの出力先を返す。
 * @param builder `buildApp`のフックが受け取るViteのビルダー。
 * @see ./static-security-headers.ts
 * @see ./placeholder-check.ts
 */
export function resolveClientDirectory({ config, environments }: ViteBuilder): string {
  return path.resolve(config.root, environments.client!.config.build.outDir);
}
