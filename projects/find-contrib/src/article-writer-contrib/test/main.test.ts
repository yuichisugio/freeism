import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

const run = promisify(execFile);
const source = fileURLToPath(new URL("..", import.meta.url));

let directory: string;

const article = (id: number, username: string, published_at: string) => ({
  id,
  title: "title",
  path: `/${username}/articles/${id}`,
  body_letters_count: 1000,
  liked_count: 10,
  bookmarked_count: 2,
  published_at,
  user: { id: username.length, username, name: username },
});

/** Zennの代わりに、決まった記事を返すcurlで動かす。 */
const main = (...args: string[]) =>
  run("/bin/bash", [join(directory, "main.sh"), ...args], {
    env: { ...process.env, PATH: `${join(directory, "bin")}:${process.env.PATH}` },
  });

const readResult = async (path: string) => {
  const [name] = await readdir(join(directory, "results"));
  return readFile(join(directory, "results", name!, path), "utf8");
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "article-writer-contrib-"));
  for (const name of ["main.sh", "config.json", "scripts"]) {
    await cp(join(source, name), join(directory, name), { recursive: true });
  }
  await mkdir(join(directory, "bin"));
  await writeFile(join(directory, "bin/gh"), "#!/bin/bash\n", { mode: 0o755 });
  await writeFile(join(directory, "bin/curl"), `#!/bin/bash\ncat "${directory}/articles.json"\n`, {
    mode: 0o755,
  });
  await writeFile(
    join(directory, "articles.json"),
    JSON.stringify({
      next_page: null,
      articles: [
        article(1, "a", "2026-12-01T08:59:59.999+09:00"),
        article(2, "bb", "2026-12-01T09:00:00.000+09:00"),
        article(3, "bb", "2027-01-01T08:59:59.000+09:00"),
        article(4, "ccc", "2027-01-01T09:00:00.000+09:00"),
      ],
    }),
  );
});
afterEach(() => rm(directory, { recursive: true }));

it("UTCでその月に公開した記事だけを、PointsのCSVに出す", async () => {
  await main("--month", "2026-12", "--criterion-id", "axis");

  const [header, ...rows] = (await readResult("points-1.csv")).trim().split("\n");
  expect(header).toBe(
    '"recipientProfileUrl","recipientAccountsOrigin","recipientAccountsUserId","recipientProvider","recipientProviderAccountId","recipientProviderUsername","evaluationCriterionId","amount","evaluationAt","memo"',
  );
  expect(rows).toEqual([
    expect.stringMatching(
      /^"https:\/\/zenn\.dev\/bb","","","","","","axis",\d+,"2026-12","article-writer-contrib ccusage"$/,
    ),
  ]);
  const { meta, data } = JSON.parse(await readResult("zenn/result-zenn.json"));
  expect(meta.analysisPeriod).toEqual({ since: "2026-12-01T00:00:00Z", until: "2026-12-31T23:59:59Z" });
  expect(data.user[0].task.map((task: { task_date: string }) => task.task_date)).toEqual([
    "2026-12-01T00:00:00Z",
    "2026-12-31T23:59:59Z",
  ]);
});

it("公開した記事のない月は、CSVを出さずに終わる", async () => {
  const { stdout } = await main("--month", "2026-02");

  const { meta } = JSON.parse(await readResult("zenn/result-zenn.json"));
  expect(meta.analysisPeriod).toEqual({ since: "2026-02-01T00:00:00Z", until: "2026-02-28T23:59:59Z" });
  expect(stdout).toContain("0人、0ファイル");
});

it("月を指定しなければ、すべての記事を計算し、PointsのCSVは出さない", async () => {
  await main();

  expect(JSON.parse(await readResult("zenn/result-zenn.json")).data.user_total_count).toBe(3);
  await expect(readResult("points-1.csv")).rejects.toThrow("ENOENT");
});
