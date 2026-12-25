import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { calculate } from "../../commands/calculate.ts";
import { exportSite } from "../../commands/export-site.ts";
import { formula, noOverrides } from "../../core/testing.ts";
import { sampleSnapshot } from "../../snapshot/sample.ts";
import { weaknesses } from "./content/weaknesses.ts";

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** 言語別のページを除く、URLの種類ごとのindex.html。 */
const pages = ["", "languages/php/", "user/", "method/", "about/", "privacy/"].flatMap((path) => [
  `${path}index.html`,
  `en/${path}index.html`,
]);
/** 順位か点を示すページ。 */
const rankingPages = pages.filter((page) => /^(en\/)?(index|languages|user)/.test(page));

/** 静的なサイトを、一時フォルダへビルドする。 */
const build = (publicDirectory: string, outDirectory: string, target?: string) =>
  execFileAsync("pnpm", ["run", "site:build", "--outDir", outDirectory], {
    cwd: packageRoot,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: "1",
      RANKING_SITE_PUBLIC_DIR: publicDirectory,
      RANKING_SITE_DEPLOY: target,
    },
  });

/** 失敗したビルドの、標準出力と標準エラーを返す。 */
const failedBuild = async (publicDirectory: string, target: string) => {
  const failure = await build(publicDirectory, join(root, "failed"), target).then(
    () => null,
    (error: { code: number; stdout: string; stderr: string }) => error,
  );
  expect(failure?.code).toBe(1);
  return `${failure!.stdout}${failure!.stderr}`;
};

let root: string;
let publicDirectory: string;
let html: Map<string, string>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "ranking-site-"));
  publicDirectory = join(root, "public");
  const outDirectory = join(root, "dist");
  const result = calculate(sampleSnapshot, formula, noOverrides);
  await exportSite(result, sampleSnapshot.activities, join(publicDirectory, "data"), true);
  // 仮のメールアドレスと施行日が残っていても、手元のビルドは通る。
  await build(publicDirectory, outDirectory);

  const files = (await readdir(outDirectory, { recursive: true })).filter((file) => file.endsWith(".html"));
  html = new Map(
    await Promise.all(
      files.map(async (file) => [file, await readFile(join(outDirectory, file), "utf8")] as const),
    ),
  );
}, 60_000);
afterAll(async () => {
  await rm(root, { recursive: true });
});

/** ページのHTMLから、idの付いた見出しのidを取り出す。 */
const headingIds = (page: string) =>
  [...html.get(page)!.matchAll(/<h2[^>]* id="([^"]+)"/g)].map(([, id]) => id);

describe("静的なサイトのビルド", () => {
  it("日英の全ページを作り、個人と404のページだけを検索エンジンから外す", () => {
    const languagePages = formula.languages.flatMap(({ id }) => [
      `languages/${id}/index.html`,
      `en/languages/${id}/index.html`,
    ]);
    expect([...html.keys()].toSorted()).toEqual([...new Set(["404.html", ...pages, ...languagePages])].toSorted());

    const noindex = [...html].filter(([, content]) => /<meta name="robots" content="noindex"/.test(content));
    expect(noindex.map(([page]) => page).toSorted()).toEqual(["404.html", "en/user/index.html", "user/index.html"]);
  });

  it("404のページは1枚に日英を入れ、両方のトップへ案内する", () => {
    const content = html.get("404.html")!;
    expect(content).toContain("ページが見つかりません");
    expect(content).toContain("Page not found");
    expect(content).toContain('href="/"');
    expect(content).toContain('href="/en/"');
  });

  it("言語ごとに、lang属性と、もう一方の言語の同じページへのリンクを付ける", () => {
    expect(html.get("method/index.html")).toContain('<html lang="ja">');
    expect(html.get("method/index.html")).toContain('href="/en/method/"');
    expect(html.get("en/method/index.html")).toContain('<html lang="en">');
    expect(html.get("en/method/index.html")).toContain('href="/method/"');
  });

  it.each(rankingPages)("%s に、版の識別子、ecosyste.msの表示、粗さの説明と計算方法へのリンクがある", (page) => {
    const content = html.get(page)!;
    const prefix = page.startsWith("en/") ? "/en" : "";

    expect(content).toContain("2027-01-15-f1");
    expect(content).toContain("https://ecosyste.ms");
    expect(content).toContain("CC BY-SA 4.0");
    expect(content).toContain(
      prefix ? "not a measure of anyone’s worth" : "人の価値を表すものではありません",
    );
    expect(content).toContain(`href="${prefix}/method/"`);
    expect(content).toContain(`href="${prefix}/method/#weaknesses"`);
  });

  it("上位の人とOSSの点を、静的なHTMLに出す", () => {
    for (const page of ["index.html", "languages/php/index.html"]) {
      const links = [...html.get(page)!.matchAll(/href="\/user\/#([^"]+)"/g)].map(([, login]) => login);
      expect(links).toEqual(["B", "A"]);
    }
    expect(html.get("en/index.html")).toContain('href="/en/user/#B"');
    expect(html.get("languages/php/index.html")).toContain('href="https://github.com/o/x"');
    expect(html.get("languages/php/index.html")).toContain("10,000");
  });

  it("対象のない言語は、表の代わりに対象がないことを示す", () => {
    expect(html.get("languages/rust/index.html")).toContain("この版には、対象のOSSがありません");
    expect(html.get("languages/rust/index.html")).not.toContain("<table");
  });

  it("計算方法のページは、日英で同じ節と、既知の弱点の全件を持つ", () => {
    expect(Object.keys(weaknesses)).toHaveLength(12);
    for (const { ja, en } of Object.values(weaknesses)) {
      expect(html.get("method/index.html")).toContain(ja.title);
      expect(html.get("en/method/index.html")).toContain(en.title);
    }
    expect(headingIds("method/index.html")).toContain("weaknesses");
    expect(headingIds("en/method/index.html")).toEqual(headingIds("method/index.html"));
  });

  it.each(pages)("%s の中で、idが重ならない", (page) => {
    const ids = [...html.get(page)!.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it("仮のメールアドレスと施行日は、プライバシーポリシーだけにある", () => {
    for (const placeholder of ["privacy@example.invalid", "YYYY-MM-DD"]) {
      const found = [...html].filter(([, content]) => content.includes(placeholder)).map(([page]) => page);
      expect(found.toSorted()).toEqual(["en/privacy/index.html", "privacy/index.html"]);
    }
  });
});

describe("配信の歯止め", () => {
  it("仮のメールアドレスと施行日のままでは、本番のビルドを失敗にする", async () => {
    const output = await failedBuild(publicDirectory, "production");
    expect(output).toContain("privacy@example.invalid");
    expect(output).toContain("YYYY-MM-DD");
  }, 30_000);

  it("公開前の確認に合格していないデータと仮のメールアドレスでは、stagingのビルドも失敗にする", async () => {
    const unpublishable = join(root, "unpublishable");
    await mkdir(join(unpublishable, "data"), { recursive: true });
    await writeFile(join(unpublishable, "data/summary.json"), JSON.stringify({ publishable: false }));

    const output = await failedBuild(unpublishable, "staging");
    expect(output).toContain("publishable");
    expect(output).toContain("privacy@example.invalid");
    expect(output).not.toContain("YYYY-MM-DD");
  }, 30_000);
});
