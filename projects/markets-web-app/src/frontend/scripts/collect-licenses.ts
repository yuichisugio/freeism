import { readFile, realpath } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { build } from "vite-plus";

/** OSSライセンスの画面に表示する、1つのライブラリ。 */
export interface License {
  name: string;
  version: string;
  license: string;
  /** ライセンスの原文。 */
  text: string;
}

/** ブラウザで動くコードの入口。TanStack Startの起動の処理も含める。 */
const ENTRIES = ["src/frontend/router.tsx", "@tanstack/react-start/client", "react-dom/client"];

/**
 * 画面で配信するコードに入る、オープンソースソフトウェアのライセンスを集める。
 * JavaScriptはViteの標準の`build.license`で、実際に取り込んだライブラリだけを集める。
 * `build.license`が数えない、CSSだけで取り込むライブラリを加える。
 */
export async function collectLicenses(): Promise<License[]> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      minify: false,
      license: { fileName: "licenses.json" },
      rolldownOptions: {
        input: ENTRIES,
        preserveEntrySignatures: "strict",
        // TanStack Startのプラグインが作る、経路の一覧など。
        external: /^(#tanstack|tanstack-start|virtual:)/,
      },
    },
  });
  const { output } = [result].flat()[0] as { output: { fileName: string; source?: unknown }[] };
  const bundled = JSON.parse(
    String(output.find(({ fileName }) => fileName === "licenses.json")!.source),
  ) as { name: string; version: string; identifier: string; text: string }[];

  // pnpmは、依存の依存を実体の場所からだけ見つけられるように置く。
  const heroUiStyles = await realpath(findPackageJSON("@heroui/styles", import.meta.url)!);
  return [
    ...bundled.map(({ name, version, identifier, text }) => ({
      name,
      version,
      license: identifier,
      text,
    })),
    await readLicense("tailwindcss", import.meta.url),
    await readLicense("tw-animate-css", pathToFileURL(heroUiStyles)),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
}

// --------------------------------------------------

/** インストールしたパッケージから、ライセンスを読む。 */
async function readLicense(name: string, importer: string | URL): Promise<License> {
  const packageJson = findPackageJSON(name, importer)!;
  const { version, license } = JSON.parse(await readFile(packageJson, "utf8")) as License;
  const text = await readFile(join(dirname(packageJson), "LICENSE"), "utf8");
  return { name, version, license, text: text.trim() };
}
