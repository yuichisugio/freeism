import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Plugin } from "vite-plus";

/** 運営者が公開の前に確定する、仮の窓口メール。 */
const EMAIL = "privacy@example.invalid";

/** 規約とポリシーの附則に書く、仮の施行日。 */
const EFFECTIVE_DATE = "YYYY-MM-DD";

/**
 * 施行日を書くページのHTMLと、日英の本文を持つJavaScript。
 * ほかのページでは、日付の書式の説明として使える。
 */
const LEGAL_FILE_PATTERN = /^(?:(?:terms|privacy)\.html|assets\/(?:terms|privacy)-.+\.js)$/;

/**
 * 静的ファイルの出力に、仮の窓口メールと施行日が残っていないかを確かめる。
 * 配信先が`production`のビルドは失敗にし、ほかのビルドでは警告を出す。
 * 静的生成の後に動くように、`tanstackStart()`より後ろに並べる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー
 */
export function placeholderCheck(): Plugin {
  return {
    name: "markets-placeholder-check",
    enforce: "post",
    apply: "build",
    buildApp: {
      order: "post",
      async handler(builder) {
        const { mode, logger, root } = builder.config;
        const directory = resolve(root, builder.environments.client!.config.build.outDir);
        const paths = (await readdir(directory, { recursive: true })).filter((path) =>
          /\.(html|js)$/.test(path),
        );
        const placeholders = findPlaceholders(
          await Promise.all(
            paths.sort().map(async (path) => ({
              path,
              content: await readFile(join(directory, path), "utf8"),
            })),
          ),
        );
        if (placeholders.length === 0) return;
        const message = `仮の値が残っています。公開の前に、src/frontend/content/の本文で確定してください。\n${placeholders.join("\n")}`;
        if (mode === "production") throw new Error(message);
        logger.warn(message);
      },
    },
  };
}

/** 仮の値を、`ファイル: 値`の形で並べる。 */
export function findPlaceholders(files: readonly { path: string; content: string }[]): string[] {
  return files.flatMap(({ path, content }) =>
    [EMAIL, ...(LEGAL_FILE_PATTERN.test(path) ? [EFFECTIVE_DATE] : [])]
      .filter((placeholder) => content.includes(placeholder))
      .map((placeholder) => `${path}: ${placeholder}`),
  );
}
