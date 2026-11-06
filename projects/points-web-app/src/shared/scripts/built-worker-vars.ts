import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ViteBuilder } from "vite";

/**
 * ビルドの最後に動くプラグインが使う、ビルドしたWorkerの`vars`。
 */
interface BuiltWorkerVars {
  APP_ENV: string;
  APP_HOST: string;
}

/**
 * 画面とWorkerのビルドの後に、静的ファイルの出力先と、ビルドしたWorkerの`vars`を返す。
 * `vars`は、Cloudflare Vite pluginがWorkerの出力先へ書いた`wrangler.json`から読む。
 * @param builder `buildApp`のフックが受け取るViteのビルダー。
 * @see ./static-security-headers.ts
 * @see ./placeholder-check.ts
 */
export async function readBuiltWorkerVars(
  builder: ViteBuilder,
): Promise<{ clientDirectory: string; vars: BuiltWorkerVars }> {
  const { client, ssr } = builder.environments;
  if (client === undefined || ssr === undefined) {
    throw new Error("The client and ssr environments are required to read the built Worker vars");
  }
  const { root } = builder.config;
  const { vars } = JSON.parse(
    await readFile(path.resolve(root, ssr.config.build.outDir, "wrangler.json"), "utf8"),
  ) as { vars: BuiltWorkerVars };
  return { clientDirectory: path.resolve(root, client.config.build.outDir), vars };
}
