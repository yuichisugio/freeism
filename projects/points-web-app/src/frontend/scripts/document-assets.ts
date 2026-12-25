import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "vite";

/**
 * ライセンスの一覧の出力先。
 * Viteの`build.license`の`fileName`と同じにする。
 */
const LICENSES_FILE_NAME = "licenses.json";

/**
 * 画面のCSSの`@import`だけで取り込む依存と、その依存を取り込むパッケージ。
 * JSで読み込まない依存は`build.license`の一覧に出ないため、同じ形の項目を補う。
 * JSからも読み込まれて一覧に出ている依存は、重ねて足さない。
 * `tw-animate-css`は`@heroui/styles`のCSSが取り込む。
 */
const CSS_ONLY_PACKAGES = [
  { name: "tailwindcss", importer: "." },
  { name: "@heroui/styles", importer: "." },
  { name: "tw-animate-css", importer: "@heroui/styles" },
] as const;

/**
 * ライセンス本文のファイル名。
 * Viteの`build.license`と同じく、大文字小文字を区別せずに探す。
 */
const LICENSE_FILE = /^(?:license|licence|copying)/i;

/**
 * Viteの`build.license`が`/licenses.json`へ出力する、依存の1件。
 * CSSだけで取り込む依存も、同じ形の項目を補う。
 */
export interface LicenseEntry {
  name: string;
  version: string;
  identifier?: string;
  text?: string;
}

/**
 * 文書の画面が使う静的ファイルを、画面のビルドの出力へ足すViteのプラグイン。
 * `/licenses.json`へCSSだけで取り込む依存の項目を補い、`dist/openapi.json`を`/openapi.json`として出力する。
 * 静的生成は画面のビルドの後に行うため、`/licenses`・`/docs/api`の静的HTMLはこれらのファイルから作る。
 * `dist/openapi.json`は、ビルドの前に`pnpm run openapi:generate`で生成する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ossライセンス画面
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメント画面
 * @see ../../backend/test/integration/static-assets.test.ts
 */
export function documentAssets(): Plugin {
  return {
    name: "points:document-assets",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle: {
      // `build.license`の一覧を出力する、Vite標準のプラグインの後に動かす。
      order: "post",
      async handler(_, bundle) {
        const { root } = this.environment.config;
        const licenses = bundle[LICENSES_FILE_NAME];
        if (licenses?.type !== "asset") {
          throw new Error(`${LICENSES_FILE_NAME} is not emitted by build.license`);
        }
        const entries = JSON.parse(String(licenses.source)) as LicenseEntry[];
        const listed = new Set(entries.map(({ name, version }) => `${name}@${version}`));
        const cssOnlyEntries = CSS_ONLY_PACKAGES.map((cssPackage) =>
          readLicenseEntry(root, cssPackage),
        ).filter(({ name, version }) => !listed.has(`${name}@${version}`));
        licenses.source = JSON.stringify([...entries, ...cssOnlyEntries], null, 2);
        this.emitFile({
          type: "asset",
          fileName: "openapi.json",
          source: await readFile(path.join(root, "dist/openapi.json"), "utf8"),
        });
      },
    },
  };
}

// --------------------------------------------------

/**
 * パッケージの`package.json`とライセンス本文から、`build.license`と同じ形の項目を作る。
 * パッケージは、それを取り込むパッケージの場所から、Node.jsと同じく`node_modules`をたどって探す。
 */
function readLicenseEntry(
  root: string,
  { name, importer }: (typeof CSS_ONLY_PACKAGES)[number],
): LicenseEntry {
  const importerDirectory = importer === "." ? root : findInstalledPackage(root, importer);
  const directory = findInstalledPackage(importerDirectory, name);
  const { version, license } = JSON.parse(
    readFileSync(path.join(directory, "package.json"), "utf8"),
  ) as { version: string; license?: string };
  const licenseFile = readdirSync(directory).find((file) => LICENSE_FILE.test(file));
  return {
    name,
    version,
    ...(license === undefined ? {} : { identifier: license.trim() }),
    ...(licenseFile === undefined
      ? {}
      : { text: readFileSync(path.join(directory, licenseFile), "utf8").trim() }),
  };
}

/**
 * `fromDirectory`から親へたどり、最初に見つかる`node_modules/<name>`の実体の場所を返す。
 * `exports`で`package.json`を公開しないパッケージにも使う。
 */
function findInstalledPackage(fromDirectory: string, name: string): string {
  for (let directory = fromDirectory; ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    if (path.dirname(directory) === directory) {
      throw new Error(`${name} is not installed`);
    }
  }
}
