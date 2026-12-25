import type { Plugin } from "vite-plus";

import { readBuiltWorker, readStaticFiles, type StaticFile } from "./built-worker.ts";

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
        const { directory, appEnv } = await readBuiltWorker(builder);
        const placeholders = findPlaceholders(await readStaticFiles(directory, /\.(html|js)$/));
        if (placeholders.length === 0) return;
        const message = `仮の値が残っています。公開の前に、src/frontend/content/の本文で確定してください。\n${placeholders.join("\n")}`;
        if (appEnv === "production") throw new Error(message);
        builder.config.logger.warn(message);
      },
    },
  };
}

/** 仮の値を、`ファイル: 値`の形で並べる。 */
export function findPlaceholders(files: readonly StaticFile[]): string[] {
  return files.flatMap(({ path, content }) =>
    [EMAIL, ...(LEGAL_FILE_PATTERN.test(path) ? [EFFECTIVE_DATE] : [])]
      .filter((placeholder) => content.includes(placeholder))
      .map((placeholder) => `${path}: ${placeholder}`),
  );
}
