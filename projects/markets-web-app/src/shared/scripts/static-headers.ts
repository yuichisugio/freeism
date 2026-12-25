import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Hono } from "hono";
import type { Plugin } from "vite-plus";

import { createSecurityHeaders } from "../utils/security-headers.ts";
import { readBuiltWorker, readStaticFiles } from "./built-worker.ts";

/** `src`のない、インラインスクリプトの本文。 */
const INLINE_SCRIPT_PATTERN = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;

/**
 * 静的配信の応答ヘッダーを決める`_headers`を、静的ファイルの出力先へ書く。
 * 全HTMLがそろう静的生成の後に動くように、`tanstackStart()`より後ろに並べる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 * @see ../../backend/test/integration/static-assets.test.ts
 */
export function staticHeaders(): Plugin {
  return {
    name: "markets-static-headers",
    enforce: "post",
    apply: "build",
    buildApp: {
      order: "post",
      async handler(builder) {
        const { directory, appHost } = await readBuiltWorker(builder);
        const pages = await readStaticFiles(directory, /\.html$/);
        await writeFile(
          join(directory, "_headers"),
          await renderStaticHeaders(
            pages.map(({ content }) => content),
            appHost,
          ),
        );
      },
    },
  };
}

/**
 * 最終成果物の全HTMLから、`_headers`の内容を作る。
 * 共通のヘッダーと値は、Workerの応答と同じミドルウェアから取り出す。
 */
export async function renderStaticHeaders(
  pages: readonly string[],
  appHost: string,
): Promise<string> {
  if (pages.length === 0) throw new Error("静的ファイルの出力先に、HTMLが1件もありません。");
  const hashes = pages.flatMap((html) =>
    [...html.matchAll(INLINE_SCRIPT_PATTERN)].map(
      ([, script]) => `'sha256-${createHash("sha256").update(script!).digest("base64")}'`,
    ),
  );
  const app = new Hono()
    .use(createSecurityHeaders([...new Set(hashes)]))
    .get("/", (c) => c.body(null));
  const { headers } = await app.request("/", undefined, { APP_HOST: appHost });
  return [
    "/*",
    ...[...headers].map(([name, value]) => `  ${name}: ${value}`),
    // 公開プロフィールは、検索エンジンの検索結果に載せない。
    "/users/*",
    "  X-Robots-Tag: noindex",
    "",
  ].join("\n");
}
