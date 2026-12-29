/**
 * サイトで試した点が、同じ入力でスクリプトを動かした点と同じになることを確かめる。
 * @see ../../docs/specification/v0.2/scripts-and-site.ja.md 完成の条件
 */
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { calculate } from "../../src/oss-contributor-ranking/commands/calculate.ts";
import { formula, noOverrides } from "../../src/oss-contributor-ranking/core/testing.ts";
import { sampleSnapshot } from "../../src/oss-contributor-ranking/snapshot/sample.ts";
import { activityWeights, kindsOf, measure, type KindId, type Values } from "./lib/kinds.ts";
import { siteScripts } from "./lib/scripts.ts";

const run = promisify(execFile);
const source = fileURLToPath(new URL("../../src/", import.meta.url));
const kinds = kindsOf("ja");

const CREATED_AT = "2020-01-01T00:00:00Z";
/** リポジトリが作られてからの日数を、日時にする。 */
const dateOf = (days: number) =>
  new Date(Date.parse(CREATED_AT) + days * 86_400_000).toISOString().replace(".000Z", "Z");
const numberOf = (values: Values, key: string) => values[key] as number;

/** バーの両端と、結果の例の量。 */
const inputsOf = (id: KindId): Values[] => {
  const edge = (choose: (limit: number) => number, option: number) =>
    Object.fromEntries(
      kinds[id].inputs.map((input) =>
        "options" in input
          ? [input.key, Object.keys(input.options)[option]!]
          : [input.key, choose(input.limit)],
      ),
    );
  const examples = siteScripts.flatMap(({ examples: people }) =>
    people.flatMap(({ deeds }) => deeds.filter(({ kind }) => kind === id).map(({ values }) => values)),
  );
  return [edge(() => 0, 0), edge((limit) => limit, 1), edge((limit) => Math.ceil(limit / 7), 0), ...examples];
};
const pointsOf = (id: KindId) => inputsOf(id).map((values) => measure(kinds[id], values).point);

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "script-points-"));
});
afterAll(() => rm(directory, { recursive: true }));

it("特定のOSSの開発者：すべての作業の点が一致する", async () => {
  const tasks = {
    commit: "create_commit_with_pr",
    pull: "create_pull_request",
    review: "pr_review",
    issue: "create_issue",
    star: "star",
    sponsor: "sponsor",
  } as const;
  const ids = Object.keys(tasks) as (keyof typeof tasks)[];
  const path = join(directory, "developer.json");
  const user = ids.map((id) => ({
    task: inputsOf(id).map((values) => ({
      task_name: tasks[id],
      task_date: dateOf(numberOf(values, "day")),
      task_start: dateOf(numberOf(values, "day") - (numberOf(values, "wait") || 0)),
      letter_count: values.letters,
      lines_of_code: values.lines,
      good_reaction: values.good,
      // マージされたプルリクエストは、コミットとして数える。
      state: values.state ?? "OPEN",
    })),
  }));
  await writeFile(path, JSON.stringify({ meta: { repository: { created_at: CREATED_AT } }, data: { user } }));

  const files = ["calc-contrib-utils", ...Object.values(tasks).map((name) => name.replaceAll("_", "-"))];
  const program = [
    `SCRIPT_DIR="${source}github-developer-contrib"`,
    `OUTPUT_CALC_CONTRIB_VERBOSE_JSON_PATH="${path}"`,
    ...files.map((file) => `source "$SCRIPT_DIR/scripts/calc-contrib/${file}.sh"`),
    ...Object.values(tasks).map((name) => `calc_${name}`),
  ].join("\n");
  await run("bash", ["-c", program]);

  const result = JSON.parse(await readFile(path, "utf8")) as {
    data: { user: { task: { contribution_point: number }[] }[] };
  };
  const points = result.data.user.map(({ task }) => task.map((one) => one.contribution_point));
  expect(points).toEqual(ids.map(pointsOf));
});

it("OSSの記事の執筆者：記事の点が一致する", async () => {
  const folder = join(directory, "writer");
  await cp(join(source, "article-writer-contrib"), folder, {
    recursive: true,
    filter: (path) => !path.endsWith("/results"),
  });
  const config = JSON.parse(await readFile(join(folder, "config.json"), "utf8"));
  await writeFile(
    join(folder, "config.json"),
    JSON.stringify({ ...config, repository_created_at: CREATED_AT }),
  );
  const articles = inputsOf("article").map((values, index) => ({
    id: index + 1,
    title: "",
    path: `/a/articles/${index + 1}`,
    body_letters_count: values.letters,
    liked_count: values.likes,
    bookmarked_count: values.marks,
    published_at: dateOf(numberOf(values, "day")),
    user: { id: 1, username: "a", name: "a" },
  }));
  await writeFile(join(folder, "articles.json"), JSON.stringify({ next_page: null, articles }));
  await mkdir(join(folder, "bin"));
  await writeFile(join(folder, "bin/gh"), "#!/bin/bash\n", { mode: 0o755 });
  await writeFile(join(folder, "bin/curl"), `#!/bin/bash\ncat "${folder}/articles.json"\n`, { mode: 0o755 });

  await run("bash", [join(folder, "main.sh")], {
    env: { ...process.env, PATH: `${join(folder, "bin")}:${process.env.PATH}` },
  });

  const [name] = await readdir(join(folder, "results"));
  const result = JSON.parse(
    await readFile(join(folder, "results", name!, "zenn/result-zenn.json"), "utf8"),
  ) as { data: { user: { task: { id: number; contribution_point: number }[] }[] } };
  const tasks = result.data.user[0]!.task.toSorted((a, b) => a.id - b.id);
  // サイトは、点を小数2桁か整数に丸めて見せる。
  pointsOf("article").forEach((point, index) =>
    expect(Math.abs(point - tasks[index]!.contribution_point)).toBeLessThanOrEqual(0.5),
  );
  expect(tasks).toHaveLength(inputsOf("article").length);
});

it("広く使われているOSS：点が一致する", async () => {
  const config = JSON.parse(await readFile(join(source, "github-oss-contrib/config.json"), "utf8"));
  const points: number[] = [];
  for (const [index, { npm, stars }] of inputsOf("used").entries()) {
    const output = join(directory, `popular-${index}`);
    await mkdir(output);
    const input = join(output, "processed.json");
    await writeFile(
      input,
      JSON.stringify({
        meta: { weighting: config.weighting },
        data: { npm_download_count: { value: npm }, github_star_count: { value: stars } },
      }),
    );
    await run("bash", [
      "-c",
      `OUTPUT_DIR="${output}"; OUTPUT_PROCESSED_INTEGRATED_DATA_PATH="${input}"
source "${source}github-oss-contrib/scripts/calc-contrib/integration.sh"; calc_contrib`,
    ]);
    const { data } = JSON.parse(await readFile(join(output, "calc-contrib/result.json"), "utf8"));
    points.push(data.contribution_point);
  }
  expect(points).toEqual(pointsOf("used"));
});

it("開発で使っているOSS：点が一致する", async () => {
  const folder = join(directory, "dependency");
  await mkdir(folder);
  for (const file of ["main.sh", "config.json"]) {
    await cp(join(source, "dependencies-oss-contrib", file), join(folder, file));
  }
  const data = inputsOf("rated").map((evaluationCriteria, index) => ({
    repo: `owner/oss-${index}`,
    evaluation: { evaluationCriteria },
  }));
  await writeFile(join(folder, "dependencies.json"), JSON.stringify({ meta: {}, data }));

  await run("bash", [join(folder, "main.sh")]);

  const [file] = await readdir(join(folder, "results/owner_oss-0"));
  const result = JSON.parse(await readFile(join(folder, "results/owner_oss-0", file!), "utf8")) as {
    data: { evaluation: { result: number } }[];
  };
  pointsOf("rated").forEach((point, index) =>
    expect(point).toBeCloseTo(result.data[index]!.evaluation.result, 2),
  );
});

it("特定のOSSの開発者：重みの設定にある要素だけを、スクリプトが点に掛ける", async () => {
  const options = {
    repo_creation_to_task_period: "repo-creation-to-task-period",
    amount_of_work: "amount-of-work",
    amount_of_reaction: "amount-of-reaction",
    response_speed: "response-speed",
    state: "state",
  };
  for (const [task, weight] of Object.entries(activityWeights)) {
    const file = join(source, `github-developer-contrib/scripts/calc-contrib/${task.replaceAll("_", "-")}.sh`);
    const command = await readFile(file, "utf8");
    const used = Object.entries(options).filter(([, option]) => command.includes(`--${option} "true"`));
    expect(used.map(([key]) => key).toSorted(), task).toEqual(
      Object.keys(weight).filter((key) => key in options).toSorted(),
    );
  }
});

it("OSS全体の貢献者：参加したOSSごとの点が一致する", () => {
  const { people, oss } = calculate(sampleSnapshot, formula, noOverrides);
  const contributions = people.flatMap((person) => person.contributions);

  expect(contributions).toHaveLength(3);
  for (const { repository, commits, pullRequests, issues, points } of contributions) {
    const project = oss.find((one) => one.repository === repository)!;
    const { point } = measure(kinds.share, {
      commits,
      pullRequests,
      issues,
      ossPoints: project.points,
      activity: project.activity,
    });
    expect(Math.abs(point - points)).toBeLessThanOrEqual(0.5);
  }
});
