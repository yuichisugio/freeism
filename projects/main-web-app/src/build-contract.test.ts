import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vite-plus/test";

const execFileAsync = promisify(execFile);
const projectRoot = new URL("../", import.meta.url);
const builtRoot = new URL("../dist/index.html", import.meta.url);
const builtNotFound = new URL("../dist/404.html", import.meta.url);

describe("portal production build contract", () => {
  beforeAll(async () => {
    await execFileAsync("pnpm", ["exec", "astro", "build"], {
      cwd: projectRoot,
    });
  }, 30_000);

  it("publishes the production canonical URL", async () => {
    expect(await readFile(builtRoot, "utf8")).toContain(
      '<link rel="canonical" href="https://freeism.app/">',
    );
  });

  it("publishes the share metadata of the top page", async () => {
    const topPage = await readFile(builtRoot, "utf8");

    expect(topPage).toContain('<meta property="og:title" content="Freeism | 貢献へ報いる仕組み">');
    expect(topPage).toContain('<meta property="og:url" content="https://freeism.app/">');
    expect(topPage).toContain('<meta name="twitter:card" content="summary">');
  });

  it("publishes a 404 page that links to the top page", async () => {
    const notFoundPage = await readFile(builtNotFound, "utf8");

    expect(notFoundPage).toContain('<meta name="robots" content="noindex">');
    expect(notFoundPage).toContain('href="/"');
  });
});
