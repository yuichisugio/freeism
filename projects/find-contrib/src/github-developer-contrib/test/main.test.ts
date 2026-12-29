import { execFile } from "node:child_process";
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const run = promisify(execFile);
const source = fileURLToPath(new URL("..", import.meta.url));
const HEADER =
  '"recipientProfileUrl","recipientAccountsOrigin","recipientAccountsUserId","recipientProvider","recipientProviderAccountId","recipientProviderUsername","evaluationCriterionId","amount","evaluationAt","memo"';

/** GitHubの利用者。 */
const user = (databaseId: number, id = `U_${databaseId}`) => ({
  __typename: "User",
  databaseId,
  id,
  login: `user${databaseId}`,
  name: `User ${databaseId}`,
  url: `https://github.com/user${databaseId}`,
});
const reaction = (databaseId: number, createdAt: string) => ({
  id: `REA_${databaseId}`,
  content: "HEART",
  createdAt,
  user: user(databaseId),
});
/** 一覧の件数と、最後のリアクション。 */
const count = (totalCount: number) => ({ totalCount });
const reactions = (...dates: string[]) => ({
  totalCount: dates.length,
  nodes: dates.slice(0, 1).map((createdAt) => ({ createdAt })),
});

const pullRequest = (number: number, publishedAt: string, updatedAt: string, rest = {}) => ({
  id: `PR_${number}`,
  title: "title",
  bodyText: "body",
  state: "OPEN",
  additions: 10,
  deletions: 0,
  publishedAt,
  updatedAt,
  author: user(100 + number),
  ...rest,
});

/** 2026年12月を中心にした、GitHubの記録。 */
const github = {
  repository: {
    id: "R_1",
    databaseId: 1,
    name: "repo",
    createdAt: "2026-01-01T00:00:00Z",
    url: "https://github.com/owner/repo",
    owner: { login: "owner", __typename: "Organization", databaseId: 1, id: "O_1" },
    fundingLinks: [],
    defaultBranchRef: { name: "main" },
  },
  pullRequests: [
    pullRequest(1, "2026-11-20T00:00:00Z", "2026-12-05T00:00:00Z", {
      reviews: count(2),
      comments: count(2),
    }),
    pullRequest(2, "2026-11-01T00:00:00Z", "2026-11-10T00:00:00Z", {
      reactions: reactions("2026-12-08T00:00:00Z"),
    }),
    pullRequest(3, "2026-11-02T00:00:00Z", "2026-11-11T00:00:00Z", {
      comments: count(1),
      reactions: reactions("2026-11-11T00:00:00Z"),
    }),
    pullRequest(4, "2026-12-10T00:00:00Z", "2027-01-10T00:00:00Z", { reviews: count(1) }),
  ],
  nodes: {
    PR_1: {
      id: "PR_1",
      publishedAt: "2026-11-20T00:00:00Z",
      reviews: [
        { id: "REV_1", author: user(1), publishedAt: "2026-11-30T23:59:59Z", bodyText: "old" },
        {
          id: "REV_2",
          author: user(2),
          publishedAt: "2026-12-05T00:00:00Z",
          bodyText: "new",
          comments: count(1),
        },
      ],
      comments: [
        {
          id: "COM_1",
          author: user(3),
          publishedAt: "2026-11-22T00:00:00Z",
          bodyText: "old",
          reactions: reactions("2026-12-07T00:00:00Z", "2026-11-23T00:00:00Z"),
        },
        {
          id: "COM_2",
          author: user(3),
          publishedAt: "2026-11-23T00:00:00Z",
          bodyText: "old",
          reactions: reactions("2026-11-24T00:00:00Z"),
        },
      ],
    },
    PR_2: { id: "PR_2", reactions: [reaction(4, "2026-12-08T00:00:00Z")] },
    PR_4: {
      id: "PR_4",
      publishedAt: "2026-12-10T00:00:00Z",
      reviews: [{ id: "REV_3", author: user(5), publishedAt: "2027-01-01T00:00:00Z" }],
    },
    REV_2: {
      id: "REV_2",
      pullRequest: { publishedAt: "2026-11-20T00:00:00Z" },
      comments: [
        {
          id: "LINE_1",
          author: user(2),
          publishedAt: "2026-12-05T00:00:00Z",
          bodyText: "line",
          reactions: reactions("2026-12-06T00:00:00Z"),
        },
      ],
    },
    COM_1: {
      id: "COM_1",
      reactions: [reaction(6, "2026-11-23T00:00:00Z"), reaction(7, "2026-12-07T00:00:00Z")],
    },
    LINE_1: { id: "LINE_1", reactions: [reaction(8, "2026-12-06T00:00:00Z")] },
  },
  commits: [
    { id: "C_1", authoredDate: "2026-11-28T00:00:00Z", author: user(9) },
    { id: "C_2", authoredDate: "2026-12-02T00:00:00Z", author: user(10, "BOT_10") },
  ].map(({ author, ...commit }) => ({
    ...commit,
    committedDate: "2026-12-02T00:00:00Z",
    message: "message",
    additions: 10,
    deletions: 0,
    authors: { nodes: [{ user: author }] },
  })),
  sponsors: [
    { id: "S_1", createdAt: "2026-11-30T23:59:59Z", sponsorEntity: user(11) },
    { id: "S_2", createdAt: "2026-12-01T00:00:00Z", sponsorEntity: user(12) },
    { id: "S_3", createdAt: "2027-01-01T00:00:00Z", sponsorEntity: user(14) },
  ],
  watchers: [user(13)],
};

let directory: string;

/** 偽のghで、写したスクリプトを動かす。 */
const main = (...args: string[]) =>
  run("/bin/bash", [join(directory, "main.sh"), "-u", "owner/repo", ...args], {
    env: {
      ...process.env,
      PATH: `${join(directory, "bin")}:${process.env.PATH}`,
      FAKE_GITHUB: join(directory, "github.json"),
      FAKE_GITHUB_LOG: join(directory, "log.txt"),
    },
  });

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "github-developer-contrib-"));
  for (const name of ["main.sh", "weighting.json", "scripts"]) {
    await cp(join(source, name), join(directory, name), { recursive: true });
  }
  await mkdir(join(directory, "bin"));
  await copyFile(join(source, "test/fake-gh.mjs"), join(directory, "bin/gh"));
  await chmod(join(directory, "bin/gh"), 0o755);
  await writeFile(join(directory, "github.json"), JSON.stringify(github));
});
afterAll(() => rm(directory, { recursive: true }));

describe("月を指定した計算", () => {
  let results: string;

  beforeAll(async () => {
    await main("-t", "pull-request,commit,sponsor,watch", "--month", "2026-12", "--criterion-id", "axis");
    results = join(directory, "results", (await readdir(join(directory, "results")))[0]!);
  }, 60_000);

  it("元のプルリクエストが前の月でも、その月に作業した人だけをCSVに出す", async () => {
    const [header, ...rows] = (await readFile(join(results, "points-1.csv"), "utf8")).trim().split("\n");

    expect(header).toBe(HEADER);
    expect(rows.map((row) => row.replace(/,\d+,/, ",点,")).toSorted()).toEqual(
      ["104", "12", "2", "4", "7", "8", "9"].map(
        (id) =>
          `"","","","github","${id}","","axis",点,"2026-12","github-developer-contrib owner/repo"`,
      ),
    );
  });

  it("行ごとのレビューコメントも、プルリクエストを出した日からの速さで数える", async () => {
    const { data } = JSON.parse(
      await readFile(join(results, "calc-contrib/result-verbose.json"), "utf8"),
    );
    const { task } = data.user.find((row: { user_database_id: number }) => row.user_database_id === 2);

    expect(task).toEqual([
      expect.objectContaining({ task_id: "LINE_1", task_name: "comment", task_start: "2026-11-20T00:00:00Z" }),
      expect.objectContaining({ task_id: "REV_2", task_name: "pr_review" }),
    ]);
  });

  it("その月に動きのないものの中身は、読みに行かない", async () => {
    const log = await readFile(join(directory, "log.txt"), "utf8");

    expect(log).toContain("COM_1");
    expect(log).not.toContain("PR_3");
    expect(log).not.toContain("COM_2");
  });
});

it.each([
  [["--month", "2026-13"], "YYYY-MM"],
  [["--month", "2026-12", "-s", "2026-12-01"], "同時に指定できません"],
  [["--criterion-id", "axis"], "--month"],
])("%jは、計算せずに理由を出す", async (args, message) => {
  const { stderr } = await main(...args);

  expect(stderr).toContain(message);
});

it.each([
  ["2026-02", "2026-02-28T23:59:59Z"],
  ["2028-02", "2028-02-29T23:59:59Z"],
  ["2026-11", "2026-11-30T23:59:59Z"],
])("%sは、%sまでを数える", async (month, until) => {
  const { stdout } = await run("/bin/bash", [
    "-c",
    'source "$0"; parse_args -u owner/repo --month "$1"',
    join(source, "scripts/utils/utils.sh"),
    month,
  ]);

  expect(stdout.trim()).toBe(`owner repo ${month}-01T00:00:00Z ${until} all ${month}`);
});

it.each([
  "https://github.com/vercel/next.js",
  "https://github.com/vercel/next.js.git",
  "https://github.com/vercel/next.js/pulls?q=is%3Aopen#top",
  "git@github.com:vercel/next.js.git",
  "vercel/next.js",
])("名前に「.」のあるリポジトリも、%sから読み取る", async (url) => {
  const { stdout } = await run("/bin/bash", [
    "-c",
    'source "$0"; parse_args -u "$1" --month 2026-12',
    join(source, "scripts/utils/utils.sh"),
    url,
  ]);

  expect(stdout).toMatch(/^vercel next\.js /);
});

describe("Pointsに登録するCSV", () => {
  it("1,000行ごとにファイルを分け、Bot、退会した人、0点の人を除く", async () => {
    const person = (index: number, rest = {}) => ({
      user_id: `U_${index}`,
      user_database_id: index,
      contribution_point: 1.5,
      ...rest,
    });
    const people = [
      person(0, { user_id: "BOT_1" }),
      person(0, { user_id: null, user_database_id: null }),
      person(0, { contribution_point: 0.4 }),
      person(1, { contribution_point: -2.5 }),
      ...Array.from({ length: 1000 }, (_, index) => person(index + 2)),
    ];
    const output = join(directory, "split");
    await mkdir(output);
    await writeFile(join(output, "input.json"), JSON.stringify({ data: { user: people } }));

    await run("/bin/bash", [
      "-c",
      `source "$0"; write_points_csv "$1/input.json" "$1" 2026-12 "" owner/repo`,
      join(source, "scripts/calc-contrib/points-csv.sh"),
      output,
    ]);

    const lines = async (name: string) =>
      (await readFile(join(output, name), "utf8")).trim().split("\n");
    const [first, second] = [await lines("points-1.csv"), await lines("points-2.csv")];
    expect(first).toHaveLength(1001);
    expect(first[1]).toContain('"github","1","","",-3,"2026-12"');
    expect(second).toEqual([HEADER, expect.stringContaining('"github","1001","","",2,')]);
  });
});
