import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "vite";

import { resolveClientDirectory } from "./client-directory";

/**
 * 公開の前に、運営が確定した値へ置き換える仮の値。
 * プライバシーポリシーの窓口の仮のメールと、利用規約・プライバシーポリシーの附則の仮の施行日とする。
 * @see ../../frontend/content/privacy.ja.md
 * @see ../../frontend/content/terms.ja.md
 */
const PLACEHOLDERS = ["privacy@example.invalid", "YYYY-MM-DD"];

/**
 * 検査する静的ファイルの拡張子。
 */
const CHECKED_FILE = /\.(?:html|js)$/;

/**
 * 配信するファイルに仮の値が残っていないかを検査する。
 * @param files 静的ファイルの出力先からの場所と内容。
 * @returns 警告の文。
 * 残っていなければ`undefined`。
 * @see ./placeholder-check.test.ts
 */
export function checkPlaceholders(files: Record<string, string>): string | undefined {
  const remaining = PLACEHOLDERS.flatMap((placeholder) => {
    const found = Object.entries(files)
      .filter(([, content]) => content.includes(placeholder))
      .map(([file]) => file)
      .toSorted();
    return found.length === 0 ? [] : [`${placeholder} remains in ${found.join(", ")}`];
  });
  return remaining.length === 0 ? undefined : `The placeholder ${remaining.join("; ")}`;
}

// --------------------------------------------------

/**
 * ビルドの最後に、静的ファイルの出力先の全HTML・JavaScriptへ`checkPlaceholders()`を掛けるViteのプラグイン。
 * 静的生成したHTMLも含めるため、TanStack Startの静的生成の後に動かす。
 * 仮の値が残っていれば、警告を出してビルドを続ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー
 */
export function placeholderCheck(): Plugin {
  return {
    name: "points:placeholder-check",
    enforce: "post",
    buildApp: {
      order: "post",
      async handler(builder) {
        const clientDirectory = resolveClientDirectory(builder);
        const files = (await readdir(clientDirectory, { recursive: true })).filter((file) =>
          CHECKED_FILE.test(file),
        );
        const contents = Object.fromEntries(
          await Promise.all(
            files.map(async (file) => [
              file,
              await readFile(path.join(clientDirectory, file), "utf8"),
            ]),
          ),
        );
        const warning = checkPlaceholders(contents);
        if (warning !== undefined) builder.config.logger.warn(warning);
      },
    },
  };
}
