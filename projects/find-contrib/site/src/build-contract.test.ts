import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { activityConfig, libraryConfig, scoring } from "./lib/kinds.ts";
import { evaluations, siteScripts } from "./lib/scripts.ts";

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));

const scriptPaths = siteScripts.map(({ folder }) => `scripts/${folder}/`);
/** 404を除く、日英の全ページ。 */
const pages = ["", ...scriptPaths, "method/", "about/", "contact/", "privacy/"].flatMap((path) => [
  `${path}index.html`,
  `en/${path}index.html`,
]);

/** 静的なサイトを、一時フォルダへビルドする。 */
const build = (outDirectory: string) =>
  execFileAsync("pnpm", ["run", "site:build", "--outDir", outDirectory], {
    cwd: packageRoot,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
  });

/** ビルドしたHTMLを、パスごとに読む。 */
const readPages = async (directory: string) => {
  const files = (await readdir(directory, { recursive: true })).filter((file) => file.endsWith(".html"));
  return new Map(
    await Promise.all(files.map(async (file) => [file, await readFile(join(directory, file), "utf8")] as const)),
  );
};

let directory: string;
let html: Map<string, string>;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "find-contrib-site-"));
  await build(directory);
  html = await readPages(directory);
}, 120_000);
afterAll(() => rm(directory, { recursive: true }));

/** ページのHTMLから、idを取り出す。 */
const idsOf = (content: string) => [...content.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);

describe("静的なサイトのビルド", () => {
  it("日英の全ページを作り、404だけを検索エンジンから外す", () => {
    expect([...html.keys()].toSorted()).toEqual(["404.html", ...pages].toSorted());
    const noindex = [...html].filter(([, content]) => content.includes('<meta name="robots" content="noindex"'));
    expect(noindex.map(([page]) => page)).toEqual(["404.html"]);
  });

  it("404のページは1枚に日英を入れ、両方のトップへ案内する", () => {
    const content = html.get("404.html")!;
    expect(content).toContain("ページが見つかりません");
    expect(content).toContain("Page not found");
    expect(content).toContain('href="/"');
    expect(content).toContain('href="/en/"');
  });

  it("言語ごとに、lang属性と、もう一方の言語の同じページへのリンクを付ける", () => {
    for (const path of ["method/", ...scriptPaths]) {
      expect(html.get(`${path}index.html`)).toContain('<html lang="ja">');
      expect(html.get(`${path}index.html`)).toContain(`href="/en/${path}"`);
      expect(html.get(`en/${path}index.html`)).toContain('<html lang="en">');
      expect(html.get(`en/${path}index.html`)).toContain(`href="/${path}"`);
    }
  });

  it.each(pages)("%s の中で、idが重ならない", (page) => {
    const ids = idsOf(html.get(page)!);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it("英語のページに、言語の切り替え以外の日本語が混ざらない", () => {
    for (const [page, content] of html) {
      if (!page.startsWith("en/")) continue;
      expect(content.replaceAll(">日本語<", "").match(/[ぁ-んァ-ヶ一-龠]+/g), page).toBeNull();
    }
  });

  it("トップから、すべてのスクリプトのページへ行ける", () => {
    for (const path of scriptPaths) expect(html.get("index.html")).toContain(`href="/${path}"`);
  });
});

describe("スクリプトのページ", () => {
  it("どのスクリプトにも、計算を試すところ、結果の例、プロンプトを出す", () => {
    for (const path of scriptPaths) {
      const content = html.get(`${path}index.html`)!;
      expect(content, path).toContain('class="play"');
      expect(content, path).toContain("結果の例");
      expect(content, path).toContain('class="place"');
      expect(content, path).toContain("プロンプトをコピー");
    }
  });
});

describe("計算方法", () => {
  it("日英で同じ節を持つ", () => {
    expect(idsOf(html.get("en/method/index.html")!)).toEqual(idsOf(html.get("method/index.html")!));
  });

  it("どのスクリプトのページからも、計算方法の、ある見出しへ行ける", () => {
    for (const prefix of ["", "en/"]) {
      const ids = idsOf(html.get(`${prefix}method/index.html`)!);
      for (const path of scriptPaths) {
        const link = new RegExp(`href="/${prefix}method/#([^"]+)"`);
        expect(ids, path).toContain(link.exec(html.get(`${prefix}${path}index.html`)!)?.[1]);
      }
    }
  });

  /** idの見出しより後の、最初の表の行を、行の見出しと、ほかの列に分けて返す。 */
  const tableAfter = (id: string) => {
    const content = html.get("method/index.html")!;
    const [table] = /<tbody>.*?<\/tbody>/s.exec(content.slice(content.indexOf(` id="${id}"`)))!;
    return [...table.matchAll(/<tr>.*?<\/tr>/gs)].map(([row]) => ({
      head: /<th[^>]*>(.*?)<\/th>/s.exec(row)![1]!,
      cells: [...row.matchAll(/<td>(.*?)<\/td>/gs)].map(([, cell]) => cell!.replaceAll(",", "")),
    }));
  };

  it("評価の表に、11の評価の満点と基準値と、試すところへのリンクを出す", () => {
    const rows = tableAfter("scoring").map(({ head, cells }) => [
      /href="([^"]+)"/.exec(head)![1],
      cells.at(-3),
      cells.at(-1),
    ]);
    expect(rows).toEqual(
      evaluations.flatMap(({ folder, kinds }) => {
        if (folder === "code-github") return [[`/scripts/${folder}/`, "1〜100", "–"]];
        return kinds.map((id) => {
          const { max, half }: { max: number; half?: number } = scoring[id as keyof typeof scoring];
          return [`/scripts/${folder}/`, String(max), String(half ?? "–")];
        });
      }),
    );
  });

  it("GitHubでの活動の表に、19種類の基本の点、基準の量、反応、速さの期間を、設定から出す", () => {
    const rows = tableAfter("activities").map(({ head, cells }) => [head, ...cells.slice(-4)]);
    const rules: Record<
      string,
      { max: number; work?: number; reaction?: boolean; speed?: number }
    > = activityConfig.kinds;
    expect(rows).toHaveLength(19);
    expect(rows).toEqual(
      Object.entries(rules).map(([kind, { max, work, reaction, speed }]) => [
        `<code>${kind}</code>`,
        String(max),
        work ? `${work}行` : "–",
        reaction ? "○" : "–",
        speed ? `${speed}日` : "–",
      ]),
    );
  });

  it("ライブラリの点の表に、すべての管理ツールの基準値を出す", () => {
    const rows = tableAfter("github-oss-contrib");
    expect(rows.map(({ cells }) => Number(cells.at(-1)))).toEqual(
      Object.values(libraryConfig.downloads.baselines),
    );
  });

  it("規約の確かめ方を、拡張機能を集める手順と、計算方法のページに出す", () => {
    for (const prefix of ["", "en/"]) {
      expect(html.get(`${prefix}scripts/extension-chrome-web-store/index.html`)).toContain("4.4.2");
      expect(html.get(`${prefix}method/index.html`)).toMatch(/Zenn[^<]*Qiita[^<]*Google/);
    }
  });
});

describe("サイトの中のリンク", () => {
  /** サイトのパスを、ビルドしたファイルの名前にする。 */
  const fileOf = (path: string) => `${path.slice(1)}index.html`;

  it("どのページのリンクも、あるページの、ある見出しへ行く", () => {
    for (const [page, content] of html) {
      for (const [, path, id] of content.matchAll(/<a [^>]*href="(\/[^"#]*)(?:#([^"]+))?"/g)) {
        const target = html.get(fileOf(path!));
        expect(target, `${page} → ${path}`).toBeDefined();
        if (id) expect(idsOf(target!), `${page} → ${path}#${id}`).toContain(id);
      }
    }
  });

  it("問い合わせのページから開くIssueのひな形が、リポジトリにある", async () => {
    const templates = await readdir(join(packageRoot, "../../.github/ISSUE_TEMPLATE"));
    const opened = [...html.values()].flatMap((content) =>
      [...content.matchAll(/issues\/new\?template=([\w-]+\.md)/g)].map(([, name]) => name),
    );
    expect(opened.length).toBeGreaterThan(0);
    expect(templates).toEqual(expect.arrayContaining(opened));
  });
});
