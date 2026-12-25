import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "vite";

import { readBuiltWorkerVars } from "./built-worker-vars";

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
 * 本番（`APP_ENV`が`production`）のビルドでは失敗にし、ほかのビルドでは警告の文を返す。
 * 開発とテストのビルドは、仮の値のまま通す。
 * @param appEnv ビルドしたWorkerの`APP_ENV`。
 * @param files 静的ファイルの出力先からの場所と内容。
 * @returns 警告の文。
 * 残っていなければ`undefined`。
 * @see ./placeholder-check.test.ts
 */
export function checkPlaceholders(
  appEnv: string,
  files: Record<string, string>,
): string | undefined {
  const remaining = PLACEHOLDERS.flatMap((placeholder) => {
    const found = Object.entries(files)
      .filter(([, content]) => content.includes(placeholder))
      .map(([file]) => file)
      .toSorted();
    return found.length === 0 ? [] : [`${placeholder} remains in ${found.join(", ")}`];
  });
  if (remaining.length === 0) return undefined;
  const message = `The placeholder ${remaining.join("; ")}`;
  if (appEnv === "production") throw new Error(message);
  return message;
}

// --------------------------------------------------

/**
 * ビルドの最後に、静的ファイルの出力先の全HTML・JavaScriptへ`checkPlaceholders()`を掛けるViteのプラグイン。
 * 静的生成したHTMLも含めるため、TanStack Startの静的生成の後に動かす。
 * `APP_ENV`は、Cloudflare Vite pluginが出力したWorkerの設定から読む。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー
 */
export function placeholderCheck(): Plugin {
  return {
    name: "points:placeholder-check",
    enforce: "post",
    buildApp: {
      order: "post",
      async handler(builder) {
        const { clientDirectory, vars } = await readBuiltWorkerVars(builder);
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
        const warning = checkPlaceholders(vars.APP_ENV, contents);
        if (warning !== undefined) builder.config.logger.warn(warning);
      },
    },
  };
}
